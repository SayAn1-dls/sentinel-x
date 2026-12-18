import { generateMockTransaction } from '@/lib/mock-data';
import { TransactionStatus } from '@/lib/types';

// The status rule the server-side generator (lib/server/txgen.ts) applies,
// aligned with RISK_THRESHOLDS in lib/constants.ts.
function expectedStatus(riskScore: number): TransactionStatus {
  if (riskScore >= 90) return 'BLOCKED';
  if (riskScore >= 70) return 'FLAGGED';
  if (riskScore >= 45) return 'PENDING';
  return 'CLEAN';
}

describe('generateMockTransaction', () => {
  it('derives status from riskScore with the same thresholds as txgen and getRiskLevel', () => {
    // Property test: over 2000 samples the probability of missing every
    // incoherent score band (81-89 etc.) against the old rule is ~0.
    for (let i = 0; i < 2000; i++) {
      const tx = generateMockTransaction();
      expect(tx.status).toBe(expectedStatus(tx.riskScore));
    }
  });

  it('keeps status and threatLevel coherent: BLOCKED implies CRITICAL', () => {
    for (let i = 0; i < 500; i++) {
      const tx = generateMockTransaction();
      if (tx.status === 'BLOCKED') expect(tx.threatLevel).toBe('CRITICAL');
      if (tx.status === 'FLAGGED') expect(tx.threatLevel).toBe('HIGH');
    }
  });

  it('respects overrides', () => {
    const tx = generateMockTransaction({ amount: 12345, sender: 'OVERRIDE-CORP' });
    expect(tx.amount).toBe(12345);
    expect(tx.sender).toBe('OVERRIDE-CORP');
  });
});

describe('generateMockTransaction overrides', () => {
  it('re-derives status and threatLevel when the caller overrides the risk score', () => {
    for (let i = 0; i < 20; i++) {
      const tx = generateMockTransaction({ riskScore: 95 });
      expect(tx.riskScore).toBe(95);
      expect(tx.status).toBe('BLOCKED');
      expect(tx.threatLevel).toBe('CRITICAL');
    }
  });

  it('re-derives a low overridden score as clean', () => {
    const tx = generateMockTransaction({ riskScore: 5 });
    expect(tx.status).toBe('CLEAN');
    expect(tx.threatLevel).toBe('CLEAR');
  });

  it('keeps explicit status and threatLevel overrides', () => {
    const tx = generateMockTransaction({ riskScore: 95, status: 'CLEAN', threatLevel: 'LOW' });
    expect(tx.status).toBe('CLEAN');
    expect(tx.threatLevel).toBe('LOW');
  });
});
