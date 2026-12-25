import { GET as auditGET } from '@/app/api/audit/route';
import { GET as adminUsersGET } from '@/app/api/admin/users/route';
import { POST as scanPOST } from '@/app/api/scan/route';

// The routes only need NextResponse.json; the full next/server entry pulls in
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
jest.mock('@/lib/ai-scanner', () => ({
  aiScanner: {
    version: 'SX-TEST',
    scan: jest.fn(async () => ({ id: 'scan-1', threatLevel: 'CLEAR', findings: [], confidence: 10 })),
  },
}));

const { getDb } = require('@/lib/server/mongo');
const { getSessionUser } = require('@/lib/server/auth');

function makeDb() {
  const findQueries: any[] = [];
  const db = {
    collection: () => ({
      find: (query: any) => {
        findQueries.push(query);
        const toArray = async () => [];
        return { toArray, sort: () => ({ toArray, limit: () => ({ toArray }) }) };
      },
      countDocuments: async () => 0,
      insertOne: async () => ({ acknowledged: true }),
    }),
  };
  return { db, findQueries };
}

function getReq(query: string) {
  return { url: `http://localhost/api/audit${query}` } as any;
}

function postReq(body: any) {
  return { url: 'http://localhost/api/scan', headers: { get: () => null }, json: async () => body } as any;
}

beforeEach(() => {
  (getDb as jest.Mock).mockReset();
});

describe('GET /api/audit actor filter', () => {
  it('escapes regex metacharacters in the actor filter', async () => {
    const { db, findQueries } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await auditGET(getReq('?actor=A.*B'));
    expect(res.status).toBe(200);
    expect(findQueries[0].actor).toEqual({ $regex: 'A\\.\\*B', $options: 'i' });
  });

  it('does not fail on an actor containing an unbalanced parenthesis', async () => {
    const { db, findQueries } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await auditGET(getReq('?actor=%28'));
    expect(res.status).toBe(200);
    expect(findQueries[0].actor.$regex).toBe('\\(');
  });

  it('leaves a plain alphanumeric actor unchanged', async () => {
    const { db, findQueries } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    await auditGET(getReq('?actor=AGENT-001'));
    expect(findQueries[0].actor).toEqual({ $regex: 'AGENT-001', $options: 'i' });
  });
});

describe('POST /api/scan target matching', () => {
  it('escapes regex metacharacters in the target before matching', async () => {
    const { db, findQueries } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await scanPOST(postReq({ target: 'alpha.corp' }));
    expect(res.status).toBe(200);
    expect(findQueries[0].$or[0].sender.$regex).toBe('ALPHA\\.CORP');
    expect(findQueries[0].$or[1].receiver.$regex).toBe('ALPHA\\.CORP');
  });

  it('does not fail on a target containing an unbalanced parenthesis', async () => {
    const { db, findQueries } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await scanPOST(postReq({ target: 'a(' }));
    expect(res.status).toBe(200);
    expect(findQueries[0].$or[0].sender.$regex).toBe('A\\(');
  });
});

describe('GET /api/admin/users search filter', () => {
  // The route collects its filters in a list and combines them with $and, so the
  // search clause may sit inside $and rather than at the top level of the query.
  const searchOr = (query: any) => ((query.$and ?? []).find((f: any) => f.$or) ?? query).$or;

  beforeEach(() => {
    getSessionUser.mockResolvedValue({ user_id: 'admin-1', email: 'admin@sentinel.x', name: 'A', role: 'ADMIN' });
  });

  it('escapes regex metacharacters in the search term', async () => {
    const { db, findQueries } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await adminUsersGET({ url: 'http://localhost/api/admin/users?search=a.*b' } as any);
    expect(res.status).toBe(200);
    expect(searchOr(findQueries[0])[0].name).toEqual({ $regex: 'a\\.\\*b', $options: 'i' });
    expect(searchOr(findQueries[0])[1].email).toEqual({ $regex: 'a\\.\\*b', $options: 'i' });
  });

  it('does not fail on a search term containing an unbalanced parenthesis', async () => {
    const { db, findQueries } = makeDb();
    (getDb as jest.Mock).mockResolvedValue(db);
    const res = await adminUsersGET({ url: 'http://localhost/api/admin/users?search=%28' } as any);
    expect(res.status).toBe(200);
    expect(searchOr(findQueries[0])[0].name.$regex).toBe('\\(');
  });
});
