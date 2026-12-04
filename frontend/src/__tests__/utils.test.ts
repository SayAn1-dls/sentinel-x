import { getRiskLevel, formatCurrency, maskSensitive, calculateThreatIndex, clamp, generateId } from '@/lib/utils';
import { generateMockTransaction } from '@/lib/mock-data';

describe('getRiskLevel', () => {
  it('returns CRITICAL for score >= 90', () => expect(getRiskLevel(92)).toBe('CRITICAL'));
  it('returns HIGH for score >= 70', () => expect(getRiskLevel(75)).toBe('HIGH'));
  it('returns MEDIUM for score >= 45', () => expect(getRiskLevel(50)).toBe('MEDIUM'));
  it('returns LOW for score >= 20', () => expect(getRiskLevel(25)).toBe('LOW'));
  it('returns CLEAR for score < 20', () => expect(getRiskLevel(10)).toBe('CLEAR'));
});

describe('formatCurrency', () => {
  it('formats USD correctly', () => {
    expect(formatCurrency(1500, 'USD')).toContain('1,500');
  });
  it('defaults to USD', () => {
    expect(formatCurrency(1000)).toContain('1,000');
  });
});

describe('maskSensitive', () => {
  it('masks middle characters', () => {
    const result = maskSensitive('ALPHA-CORP-001');
    expect(result.startsWith('ALPH')).toBe(true);
    expect(result).toContain('*');
  });
  it('masks short strings fully', () => {
    expect(maskSensitive('AB')).toBe('****');
  });
  it('never throws for 5-8 character values', () => {
    for (const len of [5, 6, 7, 8]) {
      const value = 'A'.repeat(len);
      expect(() => maskSensitive(value)).not.toThrow();
    }
  });
  it('never returns the full input for values longer than 4 chars', () => {
    for (const len of [5, 6, 7, 8, 9, 16]) {
      const value = 'SECRET-TOKEN-XYZ!'.slice(0, len);
      const masked = maskSensitive(value);
      expect(masked).not.toBe(value);
      expect(masked).toContain('*');
    }
  });
  it('keeps edge characters visible for 5-8 character values', () => {
    expect(maskSensitive('12345678')).toBe('12****78');
    expect(maskSensitive('12345')).toBe('12*45');
  });
});

describe('calculateThreatIndex', () => {
  it('returns 0 for empty array', () => {
    expect(calculateThreatIndex([])).toBe(0);
  });
  it('calculates higher index for critical transactions', () => {
    const txs = [
      generateMockTransaction({ threatLevel: 'CRITICAL' }),
      generateMockTransaction({ threatLevel: 'CRITICAL' }),
      generateMockTransaction({ threatLevel: 'CLEAR' }),
    ];
    const index = calculateThreatIndex(txs);
    expect(index).toBeGreaterThan(0);
  });
});

describe('clamp', () => {
  it('clamps to min', () => expect(clamp(-5, 0, 100)).toBe(0));
  it('clamps to max', () => expect(clamp(150, 0, 100)).toBe(100));
  it('keeps value in range', () => expect(clamp(50, 0, 100)).toBe(50));
});

describe('generateId', () => {
  it('generates unique IDs', () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateId()));
    expect(ids.size).toBe(100);
  });
  it('starts with SX- prefix', () => {
    expect(generateId().startsWith('SX-')).toBe(true);
  });
});
