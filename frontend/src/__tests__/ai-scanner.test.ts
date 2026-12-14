import { AIScanner } from '@/lib/ai-scanner';
import { generateMockTransaction } from '@/lib/mock-data';

describe('AIScanner', () => {
  let scanner: AIScanner;

  beforeEach(() => {
    scanner = new AIScanner();
  });

  it('exposes the model version', () => {
    expect(scanner.version).toBe('SX-FORENSIC-AI-V4.0');
  });

  it('returns a complete scan result for a target', async () => {
    const transactions = Array.from({ length: 10 }, () => generateMockTransaction());
    const result = await scanner.scan('TEST-ENTITY', transactions);
    expect(result.target).toBe('TEST-ENTITY');
    expect(result.status).toBe('COMPLETE');
    expect(result.confidence).toBeGreaterThan(0);
    expect(Array.isArray(result.findings)).toBe(true);
  }, 10000);

  it('detects smurfing in structured sub-threshold transactions', async () => {
    const transactions = Array.from({ length: 5 }, () =>
      generateMockTransaction({ amount: 9000 + Math.random() * 500, sender: 'SUSPECT-ENTITY' })
    );
    const result = await scanner.scan('SUSPECT-ENTITY', transactions);
    const types = result.findings.map(f => f.type);
    expect(types).toContain('SMURFING');
  }, 10000);

  it('returns CLEAR threat level for clean transactions', async () => {
    const transactions = [
      generateMockTransaction({ amount: 500, sender: 'CLEAN-CORP', receiver: 'LEGIT-FUND', riskScore: 5 }),
    ];
    const result = await scanner.scan('CLEAN-CORP', transactions);
    expect(['CLEAR', 'LOW']).toContain(result.threatLevel);
  }, 10000);
});

describe('AIScanner round-tripping detection', () => {
  let scanner: AIScanner;

  beforeEach(() => {
    scanner = new AIScanner();
  });

  const tx = (sender: string, receiver: string) =>
    generateMockTransaction({ sender, receiver, amount: 500 });

  it('does not flag one-way flows between entities that also appear on the other side', async () => {
    // ENTITY-A both sends and receives, but no funds ever travel back to their origin.
    const transactions = [tx('ENTITY-A', 'ENTITY-B'), tx('ENTITY-C', 'ENTITY-A')];
    const result = await scanner.scan('ENTITY-A', transactions);
    expect(result.findings.map(f => f.type)).not.toContain('ROUND_TRIPPING');
  }, 10000);

  it('flags a genuine reciprocal transfer pair', async () => {
    const out = tx('ENTITY-A', 'ENTITY-B');
    const back = tx('ENTITY-B', 'ENTITY-A');
    const result = await scanner.scan('ENTITY-A', [out, back]);
    const finding = result.findings.find(f => f.type === 'ROUND_TRIPPING');
    expect(finding).toBeDefined();
    expect(finding!.severity).toBe('HIGH');
    expect(finding!.evidence.sort()).toEqual([out.id, back.id].sort());
  }, 10000);

  it('reports only the transactions that actually form the cycle', async () => {
    const out = tx('ENTITY-A', 'ENTITY-B');
    const back = tx('ENTITY-B', 'ENTITY-A');
    const oneWay = tx('ENTITY-A', 'ENTITY-C');
    const result = await scanner.scan('ENTITY-A', [out, back, oneWay]);
    const finding = result.findings.find(f => f.type === 'ROUND_TRIPPING');
    expect(finding!.evidence.sort()).toEqual([out.id, back.id].sort());
    expect(finding!.evidence).not.toContain(oneWay.id);
  }, 10000);

  it('does not treat a self-transfer as round-tripping', async () => {
    const result = await scanner.scan('ENTITY-X', [tx('ENTITY-X', 'ENTITY-X')]);
    expect(result.findings.map(f => f.type)).not.toContain('ROUND_TRIPPING');
  }, 10000);

  it('reports no round-tripping for clean one-directional data', async () => {
    const result = await scanner.scan('ENTITY-A', [tx('ENTITY-A', 'ENTITY-B'), tx('ENTITY-A', 'ENTITY-C')]);
    expect(result.findings.map(f => f.type)).not.toContain('ROUND_TRIPPING');
  }, 10000);
});

describe('AIScanner smurfing detection', () => {
  let scanner: AIScanner;

  beforeEach(() => {
    scanner = new AIScanner();
  });

  // Sub-threshold amounts inside the structuring band; receivers are distinct so
  // the round-tripping detector never interferes with these assertions.
  const tx = (sender: string, receiver: string, amount = 9000) =>
    generateMockTransaction({ sender, receiver, amount });

  it('does not flag separate actors each making one sub-threshold transfer', async () => {
    const result = await scanner.scan('FLEET', [tx('ENTITY-A', 'ENTITY-B'), tx('ENTITY-C', 'ENTITY-D'), tx('ENTITY-E', 'ENTITY-F')]);
    expect(result.findings.map(f => f.type)).not.toContain('SMURFING');
  });

  it('flags a single actor splitting its own transfers', async () => {
    const result = await scanner.scan('ENTITY-A', [tx('ENTITY-A', 'ENTITY-B'), tx('ENTITY-A', 'ENTITY-C'), tx('ENTITY-A', 'ENTITY-D')]);
    const finding = result.findings.find(f => f.type === 'SMURFING');
    expect(finding).toBeDefined();
    expect(finding!.evidence).toHaveLength(3);
  });

  it('reports only the actor that reached the threshold', async () => {
    const smurf = [tx('ENTITY-A', 'ENTITY-B'), tx('ENTITY-A', 'ENTITY-C'), tx('ENTITY-A', 'ENTITY-D')];
    const bystander = [tx('ENTITY-E', 'ENTITY-F'), tx('ENTITY-E', 'ENTITY-G')];
    const result = await scanner.scan('FLEET', [...smurf, ...bystander]);
    const findings = result.findings.filter(f => f.type === 'SMURFING');
    expect(findings).toHaveLength(1);
    expect(findings[0].evidence.sort()).toEqual(smurf.map(t => t.id).sort());
  });

  it('does not flag two sub-threshold transfers from the same actor', async () => {
    const result = await scanner.scan('ENTITY-A', [tx('ENTITY-A', 'ENTITY-B'), tx('ENTITY-A', 'ENTITY-C')]);
    expect(result.findings.map(f => f.type)).not.toContain('SMURFING');
  });

  it('ignores amounts outside the structuring band', async () => {
    const result = await scanner.scan('ENTITY-A', [
      tx('ENTITY-A', 'ENTITY-B', 12000),
      tx('ENTITY-A', 'ENTITY-C', 12000),
      tx('ENTITY-A', 'ENTITY-D', 12000),
    ]);
    expect(result.findings.map(f => f.type)).not.toContain('SMURFING');
  });
});
