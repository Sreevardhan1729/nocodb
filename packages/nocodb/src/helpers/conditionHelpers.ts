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
 * Replace whole `@me` tokens in a user-field filter value.
 *
 * `Filter.value` is a `TEXT` column, so this is always a comma-separated
 * string (multi-user operators store `id1,id2`). Only exact tokens are
 * replaced; substrings and emails are left untouched.
 *
 * Returns the rewritten value, or `undefined` when there is no token to
 * replace.
 */
const replaceCurrentUserToken = (
  value: Filter['value'],
  replacement: string,
): string | undefined => {
  if (typeof value !== 'string') return undefined;

  let replaced = false;
  const next = value
    .split(',')
    .map((part) => {
      if (part.trim().toLowerCase() !== CURRENT_USER_TOKEN) return part;
      replaced = true;
      return replacement;
    })
    .join(',');

  return replaced ? next : undefined;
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

  if (result !== undefined) setVal(result);
};
