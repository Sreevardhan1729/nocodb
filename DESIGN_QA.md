# Design Q&A

Short written answers about table permissions and the `@me` filter, checked against the code on `develop`. Anything not traced is marked.

## 1. Direct writes to an external database

**Question.** Table permissions are enforced inside NocoDB. When a table comes from an external database, anyone with database credentials can insert or delete rows directly, bypassing "Add records: Nobody". How should NocoDB handle this? Is enforcing permissions for these writes feasible at all? If not, what should the product do instead? What happens to webhooks, audit logs and the record history for rows written directly?

**Answer.** Enforcement is not feasible there. The checks run inside NocoDB's data layer, and a direct database write never goes through it. The product should document the limit and recommend a database setup: give NocoDB's connection the write rights, and give everyone else read-only or restricted DB users. DB grants are the only real enforcement. Detecting changes after the fact is possible but heavy. Webhooks, audit logs and record history are fired from NocoDB's data layer, so rows written directly have none of them.

## 2. Where enforcement lives

**Question.** You enforce add and delete in the data layer rather than in the API routes. What did you consider instead, and what would break if you had done it in the routes? Are there any paths that write data without going through the checks you added?

**Answer.** The alternative was a check in each API route. That needs a check on every route that writes (grid, forms, bulk, API v1/v2/v3, import, any new route), and one missed route is a hole. In the data layer, `beforeInsert`, `beforeBulkInsert`, `beforeDelete` and the bulk delete paths all call one `checkPermission`. Writes that skip the checks:
- Import, duplicate and snapshot pass `skipPermissionCheck` on purpose.
- Trusted internal service users (system, trash cleanup, snapshot, sync) are never checked.
- Calls with no user are never checked.
- The legacy `BaseModel` is not covered, and MCP has not been traced.
- Direct database writes.

## 3. Requests without a signed-in user

**Question.** In one place your code allows add and delete when there is no user, and in another it denies them. Which default is right for a permission check, and why? Which request types can reach this code without a user?

**Answer.** The two checks differ. Add and delete allow a call with no user, because it is an internal call with no request behind it, and every HTTP route already requires a login. Download denies when there is no user. Fail-closed is the right default for a permission check, so download is the safer behaviour. Add and delete are allowed only because the route ACL already authenticates; tightening that by passing an explicit system user would be better. Request types that can reach this code without a user: internal and background calls and automations. Shared forms are anonymous and handled separately: they follow the grant's "enforce for forms" switch. Public shared views only read.

## 4. Data from hidden tables reaching visible ones

**Question.** A visible table can link to a hidden one and show its data through lookups, rollups and formulas. What should a member who can't see the hidden table be able to see through these fields: nothing, display values only, aggregates? Where would you enforce that?

**Answer.** Display values only, as read-only link chips. Lookups and rollups through the hidden table should be empty. Enforce this on the server in the query and link-fetch layer, not in the UI. Restricted link fetching exists (`nestedLinkQueryHelpers`).

## 5. Performance and caching

**Question.** How many permission lookups does a bulk insert of 1,000 rows trigger? If NocoDB runs on several servers behind a load balancer, how do the other servers learn that a permission changed?

**Answer.** The check runs once per call, not per row. That is one cached `Permission.list` read, plus a team or subject lookup only if the grant is "specific users". Permissions are cached through `NocoCache`, and a change clears the cache entry. With Redis configured, all servers share that cache and see the change immediately. Without Redis it is an in-memory mock per server, so other servers keep stale grants. A multi-server setup needs Redis. Browsers see changes after a reload, because realtime is EE-only.

## 6. `@me` design

**Question.** You resolve `@me` on the server for each request rather than saving the resolved user id. What are the trade-offs?

**Answer.** Resolving per request keeps one shared view working for every viewer. It never freezes the view to whoever saved it, and the same logic covers the grid, exports and the API. The costs:
- Each result depends on the viewer, so query results can't be shared between users.
- Public views and requests with no session match nothing.
- A stored `@me` can't mean a literal "@me" value.
- Exports, webhooks and automations resolve `@me` as whoever triggered them.

## 7. Restoring and undoing

**Question.** Is restoring a deleted record, or undoing a delete, an "add"? Is undoing an add a "delete"? How should your rules apply to these actions?

**Answer.** Yes to both. Undo is not a way around the rules. The UI undo replays through the normal insert and delete APIs, so the add and delete checks apply: if you can't add, you can't undo a delete. Trash restore is an EE feature and is a stub in this build (`restoreFromTrash` does nothing in CE), so nothing there can bypass the add check. If trash is enabled elsewhere, restore should count as an add.
