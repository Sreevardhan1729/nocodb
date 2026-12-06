# Table Permissions (NocoDB OSS / CE) — design

Scope: table-level permissions only. Four keys: `TABLE_VISIBILITY`,
`TABLE_RECORD_ADD`, `TABLE_RECORD_DELETE`, `TABLE_DATA_DOWNLOAD`. Field
permissions, documents, dashboards and scripts are out of scope (see "What I
cut").

Branch: `feat/table-permissions` (one commit per milestone, M1–M10).
The detailed milestone plan is in `PLAN.md`.

## 1. Plan

| # | Milestone | Outcome |
|---|-----------|---------|
| M1 | `Permission` model | list/get/set/delete with cache, validation, `isAllowed` |
| M2 | Server enforcement | visibility, add, delete (single + bulk), download |
| M3 | v3 API | `GET/PUT/DELETE /api/v3/meta/bases/:id/permissions` + ACL |
| M4 | Read path | grants in base GET payload, `usePermissions` composable |
| M5 | UI gating | tooltips, expanded form, shared form |
| M6 | Editor UI | per-table modal and Base settings → Data Permissions |
| M7 | Entry points | menus and settings enabled in CE |
| M8 | Public links | shared view/form/data links 404 on restricted tables |
| M9 | Base import | grants remapped and carried over, fail closed |
| M10 | Tests, docs, hardening | 144-case matrix, comment cleanup |

After M10: settings/modal redesign to the product mock-ups, a guard against
adding rows when add is denied, and display-only linked records when the
related table is hidden.

### Assumptions
- Roles come from NocoDB's existing hierarchy (owner > creator > editor >
  commenter > viewer). "Editors & up" means editor, creator, owner.
- **No grant = the default**, and the route ACL decides who can do it. Defaults:
  Everyone for visibility and download, Editors & up for add and delete.
- Base **owners always bypass** grants, including "Nobody", so a base can never
  be locked out of its own admin.
- The schema (`nc_permissions`, `nc_permission_subjects`, migration `nc_083`)
  and the SDK types/evaluator already existed; I built the behaviour on top.

### Open questions (decided, but worth confirming)
1. Should owners bypass "Nobody"? I chose yes (safety).
2. Should creators be able to edit add/delete/download but not visibility? I
   chose yes: visibility is owner-only, enforced in the API, not just the UI.
3. Team subjects: the API accepts them, the UI doesn't offer them, and the
   browser can't match them (the server decides). Is that acceptable for now?
4. Cross-base links: grants are per base, so the browser can't evaluate a
   grant for a table in another base.

## 2. Data model

- `nc_permissions`: `id`, `fk_workspace_id`, `base_id`, `entity`, `entity_id`,
  `permission`, `granted_type` (`role` | `user` | `nobody`), `granted_role`
  (`editor` | `creator`), `enforce_for_form`, `enforce_for_automation`,
  `created_by`, timestamps. Indexed by base and by (entity, entity_id, permission).
- `nc_permission_subjects`: `fk_permission_id`, `subject_type`, `subject_id`
  (users, teams), keyed on all three.
- One grant per (entity, entity_id, permission). `Permission.set` replaces in a
  transaction; the per-base list is cached (`CacheScope.PERMISSION`) and
  invalidated on write/delete.
- Picking a default option deletes the grant instead of storing it, so a table
  with default settings has no rows.

## 3. Enforcement (server is authoritative)

Decision lives in one place per key and reuses the SDK's `evaluatePermission`,
so client and server cannot drift.

| Key | Where it is enforced |
|-----|----------------------|
| `TABLE_VISIBILITY` | `extract-ids` middleware (table-id gate), table list/meta, nested links (display values only), lookups/rollups, public shares |
| `TABLE_RECORD_ADD` | `BaseModelSqlv2.beforeInsert`, `beforeBulkInsert` |
| `TABLE_RECORD_DELETE` | `beforeDelete`, `beforeBulkDelete`, `bulkDeleteAll`, `permanentDeleteByIds` |
| `TABLE_DATA_DOWNLOAD` | `assertTableDataDownloadAllowed` on export endpoints |

Semantics (`helpers/tableRecordPermission.ts`):
- No acting user = internal call, not checked.
- Trusted service users (system, trash cleanup, snapshot, sync) are never checked.
- Automation/workflow users follow `enforce_for_automation`.
- A shared form is anonymous: denied when the grant has `enforce_for_form`.
- Fail-open when there's no grant (route ACL decides); fail-closed when a caller
  has no id (can never match a user grant).

I removed two `permissions: []` assignments in the middleware that would have
silently bypassed every check.

**Public links:** a shared view/form/data link returns 404 when its table has
any visibility grant, since an anonymous viewer can't be matched to one.

**Import:** subjects remap by id then email against the target workspace. If a
user grant ends up with no resolvable subjects it becomes "Nobody", never
"Everyone".

## 4. API (v3, per `swagger-v3.json`)

- `GET  /api/v3/meta/bases/:baseId/permissions`
- `PUT  /api/v3/meta/bases/:baseId/permissions` (set, validates the
  `PermissionSet` schema, entity belongs to base, key/entity pairing, role,
  subjects)
- `DELETE /api/v3/meta/bases/:baseId/permissions/:id`
- ACL ops `permissionList/Set/Delete` on the creator scope; writing or deleting
  a `TABLE_VISIBILITY` grant additionally requires owner.
- Members read table grants through the base GET payload (`permissions`,
  subjects as bare ids, no emails), so the UI needs no creator-only endpoint.

## 5. Frontend

- `usePermissions`: indexed grants, `isAllowed(entity, id, key)` with owner
  bypass, anonymous-form handling, `refreshPermissions()` after a change.
- `PermissionsTooltip`: renders the slot untouched when allowed, otherwise a
  disabled-looking wrapper with a "restricted" tooltip.
- Editor: shared dropdown (`permissions/OptionSelect.vue`) and one editing
  composable (`useTablePermissionEditor`) used by the table modal, the inline
  cells in Base settings, and the table detail view.
- Gating pattern: actions are **disabled with a tooltip** (add, delete,
  upload); Download is **hidden** (existing behaviour). Nothing is
  "click then error".
- Linked records to a hidden table show display values only; chips are not
  clickable, "create record" and expand are hidden, link/unlink still work.

## 6. Trade-offs considered

- **Per-key checks in the model layer vs controllers.** Model hooks cover every
  route, bulk path, MCP and jobs with one check, at the cost of needing a
  `skipPermissionCheck` escape hatch for internal callers.
- **Store defaults or not.** Not storing them keeps the table small and makes
  "reset" trivial, but means the UI must know the default per key.
- **Owner bypass vs strictness.** Bypass prevents lock-out and matches NocoDB's
  role model; the cost is that "Nobody" doesn't apply to owners.
- **Hide vs disable.** Disable + tooltip for primary actions explains why;
  hiding is kept for menu entries to avoid dead buttons.

## 7. Verification

Automated (`packages/nocodb`, `npx jest`): **7 suites, 247 tests passing**.
- `PermissionIntegration.spec.ts`: model, cache, validation.
- `tableRecordPermissionIntegration.spec.ts`: add/delete gate semantics.
- `permissionsV3Integration.spec.ts`: 22 API tests (validation, owner-only
  visibility, subject resolution).
- `tablePermissionMatrixIntegration.spec.ts`: 144 cases, every actor
  (owner/creator/editor/commenter/viewer, listed/unlisted) × every grant ×
  the four gates.
- `BaseModelSqlv2PermissionIntegration.spec.ts`: 41 tests on the **real**
  `BaseModelSqlv2` write hooks (`beforeInsert`, `beforeBulkInsert`,
  `beforeDelete`, `beforeBulkDelete`, `bulkDeleteAll`, `permanentDeleteByIds`,
  `checkPermission`): role, Nobody, specific users, owner bypass, no grant,
  other table/permission, internal callers, and the `skipPermissionCheck`
  escape hatches. Switching the check off in the model makes 16 of them fail.
- `tableHelpersPublicShareIntegration.spec.ts`, `importTablePermissionsIntegration.spec.ts`.
- `tsc --noEmit` and ESLint are clean on the backend.

Manual edge cases: the checklist is in `DEMO.md` / the smoke test in `PLAN.md`.
**Status: not yet run end to end.** Treat it as the first thing to do before
recording the demo.

## 8. What I cut, and why

- **Field permissions**: stored by the API but not enforced; the editor no
  longer shows them. Plan scope was tables only.
- **Documents, dashboards, scripts**: EE-only code, not in this repo.
- **Team subjects in the UI**: API only; needs a team picker and a way to match
  teams in the browser.
- **Realtime updates**: other open sessions see changes after reload (CE has no
  socket layer). A refresh on tab focus was tried and removed.
- **Tests that run the full app against a real database** (the `extract-ids`
  middleware 404s and the base payload): the repo has no such harness here, and
  the `BaseModelSqlv2` hooks are covered without a database instead (above).
- **Frontend tests**: the repo has no component test harness for these views.

## 9. Known limitations
- Grants reach the browser with the base payload, so another user's change
  needs a reload.
- Only the specs matching `(Integration|Source).spec.ts` run under the repo's
  Jest config, so the broader backend and Playwright suites were not run.
