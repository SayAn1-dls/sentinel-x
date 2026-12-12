import { GET as auditGET } from '@/app/api/audit/route';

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
jest.mock('@/lib/server/seed', () => ({ ensureSeeded: jest.fn(async () => undefined) }));
jest.mock('@/lib/server/audit', () => ({ recordAudit: jest.fn(async () => undefined) }));
jest.mock('@/lib/server/auth', () => ({
  getSessionUser: jest.fn(async () => ({ user_id: 'u-1', email: 'analyst@sentinel.x', name: 'A', role: 'ANALYST' })),
  getClientIp: jest.fn(() => '127.0.0.1'),
}));

const { getDb } = require('@/lib/server/mongo');

function makeDb() {
  const calls: { limit: number | null; query: any } = { limit: null, query: null };
  const db = {
    collection: () => ({
      find: (query: any) => ({
        sort: () => ({
          limit: (n: number) => ({
            toArray: async () => {
              // Mirrors the MongoDB driver rejecting a NaN or negative limit.
              if (!Number.isFinite(n) || n < 1) throw new Error(`invalid limit: ${n}`);
              calls.limit = n;
              calls.query = query;
              return [];
            },
          }),
        }),
      }),
      countDocuments: async () => 0,
    }),
  };
  return { db, calls };
}

function req(query: string) {
  return { url: `http://localhost/api/audit${query}` } as any;
}

beforeEach(() => {
  (getDb as jest.Mock).mockReset();
});

describe('GET /api/audit limit handling', () => {
  it('falls back to the endpoint default when limit is not a number', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await auditGET(req('?limit=abc'));
    expect(res.status).toBe(200);
    expect(calls.limit).toBe(100);
  });

  it('clamps a zero limit to one row instead of going unbounded', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await auditGET(req('?limit=0'));
    expect(calls.limit).toBe(1);
  });

  it('clamps a negative limit to one row', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await auditGET(req('?limit=-5'));
    expect(calls.limit).toBe(1);
  });

  it('caps a limit above the maximum at 500', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await auditGET(req('?limit=9999'));
    expect(calls.limit).toBe(500);
  });

  it('passes a valid limit through unchanged', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await auditGET(req('?limit=25'));
    expect(calls.limit).toBe(25);
  });
});

describe('GET /api/audit timestamp bounds', () => {
  it('defaults an unparseable from to the beginning of time', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await auditGET(req('?from=abc'));
    expect(res.status).toBe(200);
    expect(calls.query.timestamp.$gte).toBe(0);
  });

  it('defaults an unparseable to to the current time', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const before = Date.now();
    const res = await auditGET(req('?to=abc'));
    expect(res.status).toBe(200);
    expect(Number.isFinite(calls.query.timestamp.$lte)).toBe(true);
    expect(calls.query.timestamp.$lte).toBeGreaterThanOrEqual(before);
  });

  it('passes valid from and to values through unchanged', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await auditGET(req('?from=1000&to=2000'));
    expect(calls.query.timestamp).toEqual({ $gte: 1000, $lte: 2000 });
  });

  it('defaults both bounds when neither is supplied', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await auditGET(req(''));
    expect(calls.query.timestamp.$gte).toBe(0);
    expect(Number.isFinite(calls.query.timestamp.$lte)).toBe(true);
  });
});
