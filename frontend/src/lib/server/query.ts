const REGEX_METACHARACTERS = /[.*+?^${}()|[\]\\]/g;

/**
 * Escape a user-supplied string so it can be used as a literal MongoDB $regex
 * pattern. Without this, metacharacters either change the meaning of the filter
 * ('.*' matches every document) or make the pattern invalid ('(' throws).
 */
export function escapeRegex(value: string): string {
  return value.replace(REGEX_METACHARACTERS, '\\$&');
}
