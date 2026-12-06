# Current-user (`@me`) filter for User fields (NocoDB OSS / CE) — design

Branch: `feat/oss-current-user-filter` (3 commits on top of `develop`).

## 1. Goal and scope

Let a filter on a **User**, **Created by** or **Last modified by** field use
"Current User" (stored as `@me`). One saved view then shows each viewer their
own records: "Assigned to me", "Created by me", "Edited by me".

Before this branch the pieces existed but were switched off in CE:
- the backend `handleCurrentUserFilter` was an empty stub, so `@me` matched nothing;
- the filter UI offered the option only in the EE build.

In scope: server-side resolution of `@me`, the filter UI option, and the
"filter active" badge for the three field types.
Out of scope: see "What I cut".

## 2. Plan

| # | Milestone | Outcome |
|---|-----------|---------|
| M1 | Server resolution | `handleCurrentUserFilter` replaces `@me` with the viewer's id per request |
| M2 | Filter UI | "Current User" option offered in the User field's filter picker |
| M3 | Indicator | the `@` badge on the Filter button covers User, Created by, Last modified by, and clears when the filter is removed |
| M4 | Tests and hardening | 9 unit tests; token matching rules; public-view behaviour |

### Assumptions
- The token is `@me` (`CURRENT_USER_TOKEN` in the SDK), already used by the EE
  build and the SDK's row-filter evaluator, so I reuse it and add no new format.
- `Filter.value` is a text column, so multi-user operators store `id1,id2`;
  `@me` can appear as one item in that list.
- The viewer is `context.user.id`, set on the request context by the auth guard.

### Open questions
1. Should a **public shared view** with an `@me` filter show nothing, or an
   error? I chose nothing (fail closed), see below.
2. Should the "Current User" option also be available as a **column default
   value** in CE? Left out, EE only today.
3. The SDK's client-side check matches `@me` case-sensitively, while the server
   accepts `@ME`. Worth aligning? Only matters for hand-written API filters.

## 3. Design

### Data model and API
None. No migration, no new endpoint. The token is stored in the existing
`Filter.value`, so saved views, API filters, exports and links all carry it
unchanged.

### Where it is resolved
Server side, per request, so the saved filter never contains a user id and each
viewer gets their own result.

- `helpers/conditionHelpers.ts` → `handleCurrentUserFilter(context, {column, filter, setVal})`.
- Called from the two places a filter value is built:
  - `db/conditionV2.ts` (generic path, also used for lookups through to a user field),
  - `db/field-handler/handlers/user/user.general.handler.ts` (User, Created by,
    Last modified by handlers).
- It rewrites only the value used to build the query (`setVal`); `filter.value`
  itself keeps `@me`, so the saved view is never changed.

Rules:
- Only columns of type User, Created by, Last modified by are touched.
- Only a **whole** token is replaced: `@me`, ` @me `, `@ME`, or `@me` inside a
  list (`@me,us_123`). `foo@me` and `me@example.com` are left alone.
- If the value has no token, or is not a string, nothing happens.
- **Public shared views and requests with no session** resolve `@me` to a
  sentinel (`___false`) that no stored user id can equal, so a positive filter
  matches nothing instead of leaking rows based on the link owner's session.
- Email values are still mapped to ids afterwards (existing behaviour); a
  resolved id has no `@`, so it passes through untouched.

### Frontend
- `cell/User/Editor.vue`: the "Current User" option is offered whenever the
  editor is rendered inside a filter (CE and EE). In EE it is also offered for
  column defaults behind the plan gate, as before.
- `toolbar/Filter/InputLite.vue`: marks its subtree as "in a filter"
  (`IsInFilterInj`) so the cell knows to offer the option.
- `toolbar/ColumnFilterMenu.vue`: the `@` badge logic no longer depends on the
  EE build; it ignores filters marked deleted (so the badge clears immediately),
  and guards non-string values.
- `composables/useColumnFilteredOrSorted.ts`: Created by and Last modified by
  columns count as user columns for the badge.

## 4. Trade-offs considered

- **Resolve on the server vs substitute in the browser.** Server-side works for
  every consumer (grid, exports, API, webhooks, linked records) and keeps saved
  views per-viewer. Browser substitution would miss all but the UI.
- **Persist `@me` vs persist the user id.** Persisting the id would freeze the
  view to whoever saved it. Persisting the token is what makes sharing useful.
- **Public views: empty vs error.** An error would break the whole shared page
  for a filter the viewer cannot see; empty is safe and predictable.
- **Whole-token replace vs substring.** Substring replacement could rewrite real
  emails or ids that happen to contain `@me`.
- **Mutating the filter vs only the query value.** Mutating `filter.value` would
  write the viewer's id back to the saved filter; `setVal` avoids that.

## 5. Verification

Automated (`packages/nocodb`, `npx jest`): **1 suite, 9 tests passing**
(`helpers/conditionHelpers.Source.spec.ts`):
single token, token in a list (with spaces), case-insensitive, Created by and
Last modified by, non-user columns ignored, substring/email lookalikes ignored,
public request sentinel, no-viewer sentinel, no token / non-string value.

Also: `tsc --noEmit` clean on the backend; ESLint clean on the changed backend
and frontend files.

Manual edge cases: see `CURRENT_USER_FILTER_DEMO.md`. **Status: not yet run end
to end**; do that before recording.

## 6. What I cut, and why

- **Column default value `@me` in CE**: the option is EE-gated; not part of the
  filter feature.
- **SQL-level tests per database**: the helper is unit-tested, but the generated
  SQL on Postgres, MySQL and SQLite is not covered by an automated test (no
  full-app harness in this repo).
- **Frontend tests**: no component test setup for the filter UI.

## 7. Known limitations
- A shared public view with an `@me` filter shows no records.