import { generateTransaction } from '@/lib/server/txgen';
import { getRiskLevel } from '@/lib/utils';

describe('generateTransaction', () => {
  it('always derives status and threatLevel from the generated risk score', () => {
    for (let i = 0; i < 200; i++) {
      const tx = generateTransaction();
      if (tx.riskScore >= 90) expect(tx.status).toBe('BLOCKED');
      else if (tx.riskScore >= 70) expect(tx.status).toBe('FLAGGED');
      else if (tx.riskScore >= 45) expect(tx.status).toBe('PENDING');
      else expect(tx.status).toBe('CLEAN');
      expect(tx.threatLevel).toBe(getRiskLevel(tx.riskScore));
    }
  });

  it('keeps the risk score inside 0-100', () => {
    for (let i = 0; i < 200; i++) {
      const tx = generateTransaction();
      expect(tx.riskScore).toBeGreaterThanOrEqual(0);
      expect(tx.riskScore).toBeLessThanOrEqual(100);
    }
  });

  it('re-derives status and threatLevel when the caller overrides the risk score', () => {
    for (let i = 0; i < 20; i++) {
      const tx = generateTransaction({ riskScore: 95 });
      expect(tx.riskScore).toBe(95);
      expect(tx.status).toBe('BLOCKED');
      expect(tx.threatLevel).toBe('CRITICAL');
    }
  });

  it('re-derives a low overridden score as clean', () => {
    const tx = generateTransaction({ riskScore: 10 });
    expect(tx.status).toBe('CLEAN');
    expect(tx.threatLevel).toBe('CLEAR');
  });

  it('keeps an explicit status override', () => {
    const tx = generateTransaction({ riskScore: 95, status: 'PENDING' });
    expect(tx.status).toBe('PENDING');
    expect(tx.threatLevel).toBe('CRITICAL');
  });

  it('keeps an explicit threatLevel override', () => {
    const tx = generateTransaction({ riskScore: 10, threatLevel: 'HIGH' });
    expect(tx.status).toBe('CLEAN');
    expect(tx.threatLevel).toBe('HIGH');
  });

  it('applies plain field overrides', () => {
    const tx = generateTransaction({ amount: 1234, sender: 'OVERRIDE-CORP', currency: 'GBP' });
    expect(tx.amount).toBe(1234);
    expect(tx.sender).toBe('OVERRIDE-CORP');
    expect(tx.currency).toBe('GBP');
  });
});
