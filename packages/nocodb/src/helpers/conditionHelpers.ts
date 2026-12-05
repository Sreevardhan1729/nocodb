import { CURRENT_USER_TOKEN, UITypes } from 'nocodb-sdk';
import type { NcContext } from 'nocodb-sdk';
import type Column from '~/models/Column';
import type Filter from '~/models/Filter';

/** Column types whose filter values are user ids and accept the `@me` token. */
const CURRENT_USER_FILTER_TYPES = new Set<string>([
  UITypes.User,
  UITypes.CreatedBy,
  UITypes.LastModifiedBy,
]);

/**
 * Sentinel used when there is no viewer to resolve `@me` against (public
 * shared view or no session). It mimics a real user id that no saved row can
 * hold, so a positive comparison matches nothing.
 */
const NO_CURRENT_USER = '___false';

/**
 * Replace whole `@me` tokens in a filter value, mirroring
 * `isFilterValueConsistOf` from `dbHelpers` (kept local so the resolver does
 * not pull the whole DB helper module into the filter hot path).
 *
 * Values are either a comma-separated string or an array. Only exact tokens
 * are replaced; substrings and emails are left untouched.
 */
const replaceCurrentUserToken = (
  value: unknown,
  replacement: string,
): { exists: boolean; value?: unknown } => {
  const isToken = (entry: unknown) =>
    typeof entry === 'string' &&
    entry.trim().toLowerCase() === CURRENT_USER_TOKEN;

  if (Array.isArray(value)) {
    const exists = value.some(isToken);
    return {
      exists,
      value: exists
        ? value.map((entry) => (isToken(entry) ? replacement : entry))
        : value,
    };
  }

  if (typeof value === 'string') {
    const parts = value.split(',');
    const exists = parts.some(isToken);
    return {
      exists,
      value: exists
        ? parts.map((part) => (isToken(part) ? replacement : part)).join(',')
        : value,
    };
  }

  return { exists: false };
};

/**
 * Replace the `@me` token in a user-field filter value with the current
 * viewer's id.
 *
 * The token is persisted in `Filter.value` and resolved per request, so a
 * saved view shows each viewer their own rows.
 */
export const handleCurrentUserFilter = (
  context: NcContext,
  param: {
    column: Column;
    filter: Filter;
    setVal: (val: string) => void;
  },
) => {
  const { column, filter, setVal } = param;

  if (!CURRENT_USER_FILTER_TYPES.has(column?.uidt as string)) return;

  // A public/shared view has no viewer; resolving there would expose rows
  // based on the link owner's session. Treat it as "no user matches".
  const userId = context?.is_public ? undefined : context?.user?.id;

  const result = replaceCurrentUserToken(
    filter?.value,
    userId ?? NO_CURRENT_USER,
  );

  if (result.exists) setVal(result.value as string);
};
