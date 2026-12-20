import { GET } from '@/app/api/admin/users/route';

// The route only needs NextResponse.json; the full next/server entry pulls in
// Fetch API globals that the jsdom test environment does not provide.
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}));

jest.mock('@/lib/server/mongo', () => ({ getDb: jest.fn() }));
jest.mock('@/lib/server/audit', () => ({ recordAudit: jest.fn(async () => undefined) }));
jest.mock('@/lib/server/auth', () => ({
  getSessionUser: jest.fn(async () => ({ user_id: 'u-admin', email: 'admin@sentinel.x', name: 'A', role: 'ADMIN' })),
  getClientIp: jest.fn(() => '127.0.0.1'),
}));

const { getDb } = require('@/lib/server/mongo');

/**
 * A tiny in-memory stand-in for the handful of driver calls the route makes, so
 * the assertions are about the documents the route counts rather than about the
 * shape of the filter it happens to build.
 */
function matches(doc: Record<string, any>, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return (cond as Record<string, any>[]).some(f => matches(doc, f));
    const value = doc[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const c = cond as Record<string, any>;
      if ('$in' in c) return (c.$in as any[]).includes(value);
      if ('$nin' in c) return !(c.$nin as any[]).includes(value);
      if ('$ne' in c) return value !== c.$ne;
      if ('$gte' in c) return value != null && new Date(value).getTime() >= new Date(c.$gte).getTime();
      if ('$regex' in c) return new RegExp(c.$regex, c.$options ?? '').test(String(value ?? ''));
    }
    return value === cond;
  });
}

function makeDb(seed: { users?: any[]; passkeys?: any[]; audit_logs?: any[] }) {
  const docs: Record<string, any[]> = {
    users: seed.users ?? [],
    passkeys: seed.passkeys ?? [],
    audit_logs: seed.audit_logs ?? [],
  };
  const db = {
    collection: (name: string) => {
      const rows = docs[name] ?? [];
      return {
        find: (filter: Record<string, any> = {}) => {
          const found = () => rows.filter(d => matches(d, filter));
          return {
            sort: (spec: Record<string, 1 | -1> = {}) => ({
              toArray: async () =>
                found().sort((a, b) => {
                  const [key, dir] = Object.entries(spec)[0] ?? [];
                  if (!key) return 0;
                  return a[key] > b[key] ? dir : a[key] < b[key] ? -dir : 0;
                }),
            }),
            toArray: async () => found(),
          };
        },
        countDocuments: async (filter: Record<string, any> = {}) => rows.filter(d => matches(d, filter)).length,
      };
    },
  };
  return db;
}

function getReq(query = '') {
  return { url: `http://localhost/api/admin/users${query}` } as any;
}

async function fetchStats(seed: Parameters<typeof makeDb>[0]) {
  (getDb as jest.Mock).mockResolvedValue(makeDb(seed));
  const res = await GET(getReq());
  expect(res.status).toBe(200);
  return (await res.json()) as {
    users: any[];
    stats: { totalUsers: number; activeToday: number; threatsBlocked: number; systemHealth: string };
  };
}

beforeEach(() => {
  (getDb as jest.Mock).mockReset();
});

describe('GET /api/admin/users stats', () => {
  it('counts a transaction blocked by an operator as a blocked threat', async () => {
    const body = await fetchStats({ audit_logs: [{ action: 'BLOCK_TRANSACTION' }] });
    expect(body.stats.threatsBlocked).toBe(1);
  });

  it('counts every block the seed wrote, so a fresh install is not stuck at zero', async () => {
    const body = await fetchStats({
      audit_logs: [
        { action: 'BLOCK_TRANSACTION' },
        { action: 'BLOCK_TRANSACTION' },
        { action: 'BLOCK_TRANSACTION' },
        { action: 'FLAG_TRANSACTION' },
      ],
    });
    expect(body.stats.threatsBlocked).toBe(3);
  });

  it('still counts blocks recorded under an older action name', async () => {
    const body = await fetchStats({
      audit_logs: [{ action: 'THREAT_BLOCKED' }, { action: 'TRANSACTION_BLOCKED' }, { action: 'LOGIN_BLOCKED' }],
    });
    expect(body.stats.threatsBlocked).toBe(3);
  });

  it('does not count flags or ordinary activity as blocked threats', async () => {
    const body = await fetchStats({
      audit_logs: [{ action: 'FLAG_TRANSACTION' }, { action: 'LOGIN' }, { action: 'ROLE_CHANGED' }],
    });
    expect(body.stats.threatsBlocked).toBe(0);
  });

  it('reports totals and activity over the last day next to the block count', async () => {
    const now = Date.now();
    const body = await fetchStats({
      users: [
        { user_id: 'u-1', email: 'one@sentinel.x', name: 'One', role: 'ADMIN', last_login: new Date(now - 60_000) },
        { user_id: 'u-2', email: 'two@sentinel.x', name: 'Two', role: 'ANALYST', last_login: new Date(now - 72 * 3600 * 1000) },
      ],
      audit_logs: [{ action: 'BLOCK_TRANSACTION' }],
    });
    expect(body.stats.totalUsers).toBe(2);
    expect(body.stats.activeToday).toBe(1);
    expect(body.stats.threatsBlocked).toBe(1);
  });

  it("attaches each user's passkey count from the passkey userId", async () => {
    const body = await fetchStats({
      users: [
        { user_id: 'u-1', email: 'one@sentinel.x', name: 'One', role: 'ADMIN' },
        { user_id: 'u-2', email: 'two@sentinel.x', name: 'Two', role: 'ANALYST' },
      ],
      passkeys: [{ userId: 'u-1' }, { userId: 'u-1' }, { userId: 'u-2' }],
    });
    expect(body.users.map(u => [u.user_id, u.passkey_count])).toEqual([
      ['u-1', 2],
      ['u-2', 1],
    ]);
  });
});
