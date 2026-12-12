const REGEX_METACHARACTERS = /[.*+?^${}()|[\]\\]/g;

/**
 * Escape a user-supplied string so it can be used as a literal MongoDB $regex
 * pattern. Without this, metacharacters either change the meaning of the filter
 * ('.*' matches every document) or make the pattern invalid ('(' throws).
 */
export function escapeRegex(value: string): string {
  return value.replace(REGEX_METACHARACTERS, '\\$&');
}

/**
 * Parse a client-supplied row limit into a value the database driver accepts.
 * Falls back when the input is missing or not a number, and clamps the rest to
 * 1..max, so a 0 (which Mongo reads as "no limit") or a negative value can
 * never widen the result set.
 */
export function parseBoundedLimit(raw: string | null | undefined, fallback = 50, max = 500): number {
  const parsed = parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, 1), max);
}

/**
 * Parse a client-supplied millisecond timestamp, falling back when it is
 * missing or unparseable. A NaN bound would otherwise be passed to the driver
 * and silently match no documents at all.
 */
export function parseTimestampBound(raw: string | null | undefined, fallback: number): number {
  const parsed = parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}
