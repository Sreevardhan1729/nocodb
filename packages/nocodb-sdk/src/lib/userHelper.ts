import { CURRENT_USER_TOKEN } from '~/lib/globals';

/**
 * Whether a single filter value item is the current-user token. Matching is
 * case-insensitive and ignores surrounding whitespace, so `@ME` is accepted
 * wherever `@me` is (the server resolves it the same way).
 */
export function isCurrentUserToken(value: unknown): boolean {
  return (
    typeof value === 'string' && value.trim().toLowerCase() === CURRENT_USER_TOKEN
  );
}

/**
 * Whether a comma-separated filter value contains the current-user token as
 * one of its items. A substring such as `foo@me` does not count.
 */
export function hasCurrentUserToken(value: unknown): boolean {
  return (
    typeof value === 'string' && value.split(',').some(isCurrentUserToken)
  );
}

/**
 * Resolve `@me` tokens in a comma-separated user default value string,
 * replacing them with the given userId and deduplicating the result.
 */
export function resolveCurrentUserToken(cdf: string, userId: string): string {
  return [
    ...new Set(
      cdf
        .split(',')
        .map((v) => (v.trim() === CURRENT_USER_TOKEN ? userId : v.trim()))
        .filter(Boolean)
    ),
  ].join(',');
}
