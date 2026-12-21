import { DELETE as deleteByBody } from '@/app/api/admin/users/route';
import { DELETE as deleteById } from '@/app/api/admin/users/[id]/route';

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
jest.mock('@/lib/server/audit', () => ({ recordAudit: jest.fn(async () => undefined) }));
jest.mock('@/lib/server/auth', () => ({
  getSessionUser: jest.fn(async () => ({ user_id: 'u-admin', email: 'admin@sentinel.x', name: 'A', role: 'ADMIN' })),
  getClientIp: jest.fn(() => '127.0.0.1'),
}));

const { getDb } = require('@/lib/server/mongo');

function matches(doc: Record<string, any>, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return (cond as Record<string, any>[]).some(f => matches(doc, f));
    const value = doc[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const c = cond as Record<string, any>;
      if ('$in' in c) return (c.$in as any[]).includes(value);
      if ('$ne' in c) return value !== c.$ne;
    }
    return value === cond;
  });
}

/** In-memory stand-in for the collections the delete handlers touch. */
function makeDb(seed: Record<string, any[]>) {
  const docs: Record<string, any[]> = {};
  for (const [name, rows] of Object.entries(seed)) docs[name] = [...rows];
  const db = {
    collection: (name: string) => {
      if (!docs[name]) docs[name] = [];
      const rows = docs[name];
      return {
        findOne: async (filter: Record<string, any>) => rows.find(d => matches(d, filter)) ?? null,
        deleteOne: async (filter: Record<string, any>) => {
          const i = rows.findIndex(d => matches(d, filter));
          if (i < 0) return { deletedCount: 0 };
          rows.splice(i, 1);
          return { deletedCount: 1 };
        },
        deleteMany: async (filter: Record<string, any>) => {
          const keep = rows.filter(d => !matches(d, filter));
          const deleted = rows.length - keep.length;
          rows.length = 0;
          rows.push(...keep);
          return { deletedCount: deleted };
        },
        insertOne: async (doc: Record<string, any>) => {
          rows.push(doc);
          return { acknowledged: true };
        },
      };
    },
  };
  return { db, docs };
}

function seed() {
  return {
    users: [
      { user_id: 'u-admin', email: 'admin@sentinel.x', name: 'Admin', role: 'ADMIN' },
      { user_id: 'u-2', email: 'two@sentinel.x', name: 'Two', role: 'ANALYST' },
      { user_id: 'u-3', email: 'three@sentinel.x', name: 'Three', role: 'ANALYST' },
    ],
    user_sessions: [
      { user_id: 'u-2', session_token: 'st_two' },
      { user_id: 'u-3', session_token: 'st_three' },
    ],
    passkeys: [
      { userId: 'u-2', id: 'pk-two' },
      { userId: 'u-3', id: 'pk-three' },
    ],
    // The passkey routes write their pending challenges here:
    // app/api/passkeys/register/options and .../login/options.
    webauthn_challenges: [
      { userId: 'u-2', type: 'registration', challenge: 'c-two' },
      { userId: 'u-2', type: 'authentication', challenge: 'c-two-auth' },
      { userId: 'u-3', type: 'registration', challenge: 'c-three' },
    ],
  };
}

const reqWithBody = (body: any) =>
  ({ url: 'http://localhost/api/admin/users', headers: { get: () => null }, json: async () => body }) as any;
const reqNoBody = () => ({ url: 'http://localhost/api/admin/users/u-2', headers: { get: () => null } }) as any;

beforeEach(() => {
  (getDb as jest.Mock).mockReset();
});

describe('DELETE /api/admin/users leaves no auth artifacts behind', () => {
  it('removes the pending WebAuthn challenges of the deleted user', async () => {
    const { db, docs } = makeDb(seed());
    (getDb as jest.Mock).mockResolvedValue(db);

    const res = await deleteByBody(reqWithBody({ userId: 'u-2' }));
    expect(res.status).toBe(200);

    expect(docs.webauthn_challenges.map(c => c.challenge)).toEqual(['c-three']);
  });

  it('removes them through the per-user route too', async () => {
    const { db, docs } = makeDb(seed());
    (getDb as jest.Mock).mockResolvedValue(db);

    const res = await deleteById(reqNoBody(), { params: Promise.resolve({ id: 'u-2' }) } as any);
    expect(res.status).toBe(200);

    expect(docs.webauthn_challenges.map(c => c.challenge)).toEqual(['c-three']);
  });

  it('still removes the user, their sessions and their passkeys', async () => {
    const { db, docs } = makeDb(seed());
    (getDb as jest.Mock).mockResolvedValue(db);

    await deleteByBody(reqWithBody({ userId: 'u-2' }));

    expect(docs.users.map(u => u.user_id)).toEqual(['u-admin', 'u-3']);
    expect(docs.user_sessions.map(s => s.session_token)).toEqual(['st_three']);
    expect(docs.passkeys.map(p => p.id)).toEqual(['pk-three']);
  });

  it("keeps the other users' challenges", async () => {
    const { db, docs } = makeDb(seed());
    (getDb as jest.Mock).mockResolvedValue(db);

    await deleteByBody(reqWithBody({ userId: 'u-2' }));

    expect(docs.webauthn_challenges).toHaveLength(1);
    expect(docs.webauthn_challenges[0].userId).toBe('u-3');
  });

  it('refuses to delete the calling admin', async () => {
    const { db, docs } = makeDb(seed());
    (getDb as jest.Mock).mockResolvedValue(db);

    const res = await deleteByBody(reqWithBody({ userId: 'u-admin' }));
    expect(res.status).toBe(400);
    expect(docs.users).toHaveLength(3);
  });
});
