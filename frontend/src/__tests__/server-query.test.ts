import { escapeRegex } from '@/lib/server/query';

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
