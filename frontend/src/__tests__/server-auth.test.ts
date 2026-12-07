import { getSessionUser } from '@/lib/server/auth';

const USER = {
  user_id: 'u-1',
  email: 'analyst@sentinel.x',
  name: 'Test Analyst',
  role: 'ANALYST' as const,
};

function makeReq(token?: string) {
  return {
    cookies: {
      get: (name: string) =>
        token && name === 'session_token' ? { value: token } : undefined,
    },
    headers: { get: () => null },
  } as any;
}

function makeDb(session: any, user: any) {
  return {
    collection: (name: string) => ({
      findOne: async () => (name === 'user_sessions' ? session : user),
    }),
  } as any;
}

describe('getSessionUser', () => {
  it('returns null when no token is present', async () => {
    const db = makeDb(null, null);
    expect(await getSessionUser(db, makeReq())).toBeNull();
  });

  it('returns the user for a valid session with a Date expiry in the future', async () => {
    const session = {
      session_token: 'tok',
      user_id: 'u-1',
      expires_at: new Date(Date.now() + 3600_000),
    };
    const db = makeDb(session, USER);
    const result = await getSessionUser(db, makeReq('tok'));
    expect(result?.user_id).toBe('u-1');
  });

  it('accepts an ISO string expiry in the future', async () => {
    const session = {
      session_token: 'tok',
      user_id: 'u-1',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    };
    const db = makeDb(session, USER);
    const result = await getSessionUser(db, makeReq('tok'));
    expect(result?.user_id).toBe('u-1');
  });

  it('returns null for an expired session', async () => {
    const session = {
      session_token: 'tok',
      user_id: 'u-1',
      expires_at: new Date(Date.now() - 1000),
    };
    const db = makeDb(session, USER);
    expect(await getSessionUser(db, makeReq('tok'))).toBeNull();
  });

  it('returns null for a corrupted expiry string instead of never expiring', async () => {
    const session = {
      session_token: 'tok',
      user_id: 'u-1',
      expires_at: 'not-a-date',
    };
    const db = makeDb(session, USER);
    expect(await getSessionUser(db, makeReq('tok'))).toBeNull();
  });

  it('returns null when expires_at is missing', async () => {
    const session = { session_token: 'tok', user_id: 'u-1' };
    const db = makeDb(session, USER);
    expect(await getSessionUser(db, makeReq('tok'))).toBeNull();
  });
});
