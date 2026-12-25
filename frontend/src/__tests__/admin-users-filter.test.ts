import { GET } from '@/app/api/admin/users/route';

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

/** In-memory filter matcher covering the operators this route can build. */
function matches(doc: Record<string, any>, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$and') return (cond as Record<string, any>[]).every(f => matches(doc, f));
    if (key === '$or') return (cond as Record<string, any>[]).some(f => matches(doc, f));
    const value = doc[key];
    if (cond === null) return value === null || value === undefined;
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const c = cond as Record<string, any>;
      if ('$in' in c) return (c.$in as any[]).includes(value);
      if ('$exists' in c) return (value !== undefined) === c.$exists;
      if ('$regex' in c) return new RegExp(c.$regex, c.$options ?? '').test(String(value ?? ''));
      if ('$gte' in c) return value != null && new Date(value).getTime() >= new Date(c.$gte).getTime();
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
  return {
    collection: (name: string) => {
      const rows = docs[name] ?? [];
      return {
        find: (filter: Record<string, any> = {}) => ({
          sort: () => ({ toArray: async () => rows.filter(d => matches(d, filter)) }),
          toArray: async () => rows.filter(d => matches(d, filter)),
        }),
        countDocuments: async (filter: Record<string, any> = {}) => rows.filter(d => matches(d, filter)).length,
      };
    },
  };
}

const USERS = [
  // Created by the session route, which never writes a status field.
  { user_id: 'u-1', email: 'one@sentinel.x', name: 'One User', role: 'ADMIN' },
  { user_id: 'u-2', email: 'two@sentinel.x', name: 'Two User', role: 'ANALYST' },
  // Suspended by an admin.
  { user_id: 'u-3', email: 'three@sentinel.x', name: 'Three User', role: 'ANALYST', status: 'suspended' },
  // Suspended and later reactivated, so it carries the literal string.
  { user_id: 'u-4', email: 'four@sentinel.x', name: 'Four User', role: 'ANALYST', status: 'active' },
];

async function listUsers(query: string) {
  (getDb as jest.Mock).mockResolvedValue(makeDb({ users: USERS }));
  const res = await GET({ url: `http://localhost/api/admin/users${query}` } as any);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { users: any[] };
  return body.users.map(u => u.user_id).sort();
}

beforeEach(() => {
  (getDb as jest.Mock).mockReset();
});

describe('GET /api/admin/users status filter', () => {
  it('counts an account with no status field as active', async () => {
    expect(await listUsers('?status=active')).toEqual(['u-1', 'u-2', 'u-4']);
  });

  it('still filters suspended accounts out of the active list', async () => {
    const active = await listUsers('?status=active');
    expect(active).not.toContain('u-3');
  });

  it('lists only the suspended accounts when asked for suspended', async () => {
    expect(await listUsers('?status=suspended')).toEqual(['u-3']);
  });

  it('applies the search and the status filter together', async () => {
    // "Three" matches the suspended account by name, so a search that ignored
    // the status filter would return it.
    expect(await listUsers('?search=three&status=active')).toEqual([]);
    expect(await listUsers('?search=four&status=active')).toEqual(['u-4']);
  });

  it('applies the role and the status filter together', async () => {
    expect(await listUsers('?role=analyst&status=active')).toEqual(['u-2', 'u-4']);
  });

  it('returns everyone when both filters are set to all', async () => {
    expect(await listUsers('?role=all&status=all')).toEqual(['u-1', 'u-2', 'u-3', 'u-4']);
  });
});
