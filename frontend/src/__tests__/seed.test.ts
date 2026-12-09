function makeDb(counts: Record<string, number>) {
  return {
    collection: (name: string) => ({
      createIndex: async () => 'ok',
      estimatedDocumentCount: async () => 0,
      insertMany: async (docs: any[]) => {
        counts[name] = (counts[name] ?? 0) + 1;
        return { insertedCount: docs.length };
      },
    }),
  } as any;
}

// Each test file gets a fresh module registry via jest.isolateModules so the
// module-level `ready` flag does not leak between cases.
function loadSeeded() {
  let mod: typeof import('@/lib/server/seed');
  jest.isolateModules(() => {
    mod = require('@/lib/server/seed');
  });
  return mod!;
}

describe('ensureSeeded', () => {
  it('seeds only once under concurrent first calls', async () => {
    const { ensureSeeded } = loadSeeded();
    const counts: Record<string, number> = {};
    const db = makeDb(counts);
    await Promise.all([ensureSeeded(db), ensureSeeded(db), ensureSeeded(db)]);
    expect(counts['transactions']).toBe(1);
    expect(counts['gateways']).toBe(1);
    expect(counts['alerts']).toBe(1);
  });

  it('skips re-seeding on later sequential calls', async () => {
    const { ensureSeeded } = loadSeeded();
    const counts: Record<string, number> = {};
    const db = makeDb(counts);
    await ensureSeeded(db);
    await ensureSeeded(db);
    expect(counts['transactions']).toBe(1);
  });

  it('allows a retry after a failed seed', async () => {
    const { ensureSeeded } = loadSeeded();
    let fail = true;
    const db = {
      collection: (name: string) => ({
        createIndex: async () => {
          if (fail) throw new Error('index build failed');
          return 'ok';
        },
        estimatedDocumentCount: async () => 0,
        insertMany: async (docs: any[]) => ({ insertedCount: docs.length }),
      }),
    } as any;
    await expect(ensureSeeded(db)).rejects.toThrow('index build failed');
    fail = false;
    await expect(ensureSeeded(db)).resolves.toBeUndefined();
  });
});
