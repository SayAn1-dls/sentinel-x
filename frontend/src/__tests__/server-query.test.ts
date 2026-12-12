import { escapeRegex, parseBoundedLimit, parseTimestampBound } from '@/lib/server/query';

describe('escapeRegex', () => {
  it('escapes every regex metacharacter', () => {
    expect(escapeRegex('.*+?^${}()|[]\\')).toBe('\\.\\*\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\');
  });

  it('leaves plain identifiers untouched', () => {
    expect(escapeRegex('AGENT-001')).toBe('AGENT-001');
    expect(escapeRegex('ALPHA-CORP')).toBe('ALPHA-CORP');
  });

  it('neutralises a wildcard-only pattern', () => {
    expect(escapeRegex('.*')).toBe('\\.\\*');
  });

  it('makes an unbalanced parenthesis a literal', () => {
    expect(escapeRegex('a(')).toBe('a\\(');
  });

  it('escapes inside otherwise normal text', () => {
    expect(escapeRegex('DARK-POOL-7 (OFFSHORE)')).toBe('DARK-POOL-7 \\(OFFSHORE\\)');
  });

  it('is idempotent-safe: escaping an escaped string double-escapes only the backslashes', () => {
    const once = escapeRegex('a.b');
    expect(once).toBe('a\\.b');
    expect(escapeRegex(once)).toBe('a\\\\\\.b');
  });
});

describe('parseBoundedLimit', () => {
  it('returns the fallback when the value is missing or unparseable', () => {
    expect(parseBoundedLimit(null, 100)).toBe(100);
    expect(parseBoundedLimit('', 100)).toBe(100);
    expect(parseBoundedLimit('abc', 100)).toBe(100);
  });

  it('clamps zero and negative values up to one', () => {
    expect(parseBoundedLimit('0', 100)).toBe(1);
    expect(parseBoundedLimit('-25', 100)).toBe(1);
  });

  it('clamps values above the maximum', () => {
    expect(parseBoundedLimit('9999', 100)).toBe(500);
    expect(parseBoundedLimit('1000', 50, 200)).toBe(200);
  });

  it('passes valid values through', () => {
    expect(parseBoundedLimit('25', 100)).toBe(25);
    expect(parseBoundedLimit('1', 100)).toBe(1);
    expect(parseBoundedLimit('500', 100)).toBe(500);
  });
});

describe('parseTimestampBound', () => {
  it('returns the fallback when the value is missing or unparseable', () => {
    expect(parseTimestampBound(null, 0)).toBe(0);
    expect(parseTimestampBound('abc', 0)).toBe(0);
    expect(parseTimestampBound(undefined, 42)).toBe(42);
  });

  it('parses a valid millisecond timestamp', () => {
    expect(parseTimestampBound('1700000000000', 0)).toBe(1700000000000);
  });

  it('keeps a legitimate zero rather than treating it as missing', () => {
    expect(parseTimestampBound('0', 99)).toBe(0);
  });
});
