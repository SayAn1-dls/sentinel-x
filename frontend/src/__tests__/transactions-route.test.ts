import { GET, POST } from '@/app/api/transactions/route';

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
  const calls: { limit: number | null; inserts: { name: string; doc: any }[] } = { limit: null, inserts: [] };
  const db = {
    collection: (name: string) => ({
      find: () => ({
        sort: () => ({
          limit: (n: number) => ({
            toArray: async () => {
              // Mirrors the MongoDB driver's rejection of a NaN or negative limit.
              if (!Number.isFinite(n) || n < 1) throw new Error(`invalid limit: ${n}`);
              calls.limit = n;
              return [];
            },
          }),
        }),
      }),
      countDocuments: async () => 0,
      insertOne: async (doc: any) => {
        calls.inserts.push({ name, doc });
        return { acknowledged: true };
      },
    }),
  };
  return { db, calls };
}

function getReq(query = '') {
  return { url: `http://localhost/api/transactions${query}` } as any;
}

function postReq(body: any) {
  return {
    url: 'http://localhost/api/transactions',
    headers: { get: () => null },
    json: async () => body,
  } as any;
}

beforeEach(() => {
  (getDb as jest.Mock).mockReset();
});

describe('GET /api/transactions limit handling', () => {
  it('falls back to the default limit when limit is not a number', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await GET(getReq('?limit=abc'));
    expect(res.status).toBe(200);
    expect(calls.limit).toBe(50);
  });

  it('clamps a zero limit to at least one row instead of going unbounded', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await GET(getReq('?limit=0'));
    expect(res.status).toBe(200);
    expect(calls.limit).toBe(1);
  });

  it('clamps a negative limit to at least one row', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await GET(getReq('?limit=-5'));
    expect(res.status).toBe(200);
    expect(calls.limit).toBe(1);
  });

  it('caps a limit above the maximum at 500', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await GET(getReq('?limit=5000'));
    expect(calls.limit).toBe(500);
  });

  it('passes a valid limit through unchanged', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await GET(getReq('?limit=25'));
    expect(calls.limit).toBe(25);
  });
});

describe('POST /api/transactions amount validation', () => {
  it('rejects a non-numeric amount without inserting', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await POST(postReq({ amount: 'abc' }));
    expect(res.status).toBe(400);
    expect(calls.inserts).toHaveLength(0);
  });

  it('rejects a non-positive amount without inserting', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await POST(postReq({ amount: -100 }));
    expect(res.status).toBe(400);
    expect(calls.inserts).toHaveLength(0);
  });

  it('accepts a valid amount and inserts it', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await POST(postReq({ amount: 500 }));
    expect(res.status).toBe(201);
    expect(calls.inserts).toHaveLength(1);
    expect(calls.inserts[0].doc.amount).toBe(500);
  });

  it('generates a transaction when no amount is supplied', async () => {
    const { db, calls } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await POST(postReq({}));
    expect(res.status).toBe(201);
    expect(typeof calls.inserts[0].doc.amount).toBe('number');
    expect(Number.isFinite(calls.inserts[0].doc.amount)).toBe(true);
  });
});
