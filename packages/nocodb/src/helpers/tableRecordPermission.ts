import {
  getStandingRole,
  isServiceUser,
  NcAccessSource,
  PermissionEntity,
  PermissionKey,
  ServiceUserType,
} from 'nocodb-sdk';
import type { NcContext } from '~/interface/config';
import { Permission } from '~/models';
import { NcError } from '~/helpers/catchError';

const FORBIDDEN_MESSAGE: Partial<Record<PermissionKey, string>> = {
  [PermissionKey.TABLE_RECORD_ADD]:
    'You do not have permission to create records in this table',
  [PermissionKey.TABLE_RECORD_DELETE]:
    'You do not have permission to delete records from this table',
};

// Internal actors that copy, sweep or sync data on the system's behalf.
const TRUSTED_SERVICE_USERS = [
  ServiceUserType.SYSTEM_USER,
  ServiceUserType.TRASH_CLEANUP_USER,
  ServiceUserType.SNAPSHOT_USER,
  ServiceUserType.SYNC_USER,
];

const AUTOMATION_SERVICE_USERS = [
  ServiceUserType.AUTOMATION_USER,
  ServiceUserType.WORKFLOW_USER,
];

/**
 * Throws 403 unless the caller passes the table's `TABLE_RECORD_ADD` /
 * `TABLE_RECORD_DELETE` grant.
 *
 * - No grant: allowed. The default (Editors & up) is already enforced by the
 *   route ACL, so a missing grant must not tighten it.
 * - Base owners get no bypass: "Nobody" binds them too. They can always change
 *   the grant (permission management is not gated by it), so they cannot lock
 *   themselves out.
 * - Shared forms are anonymous: a grant never matches them, so they are denied
 *   when `enforce_for_form` is set and allowed otherwise.
 * - Automation / workflow service users follow `enforce_for_automation` the
 *   same way. Other internal service users (system, trash cleanup, snapshot,
 *   sync) are trusted and never checked.
 * - No acting user means an internal call with no request behind it; it is not
 *   checked. Every HTTP route carries a user.
 */
export async function assertTableRecordPermission(
  context: NcContext,
  params: {
    modelId: string;
    permission:
      | PermissionKey.TABLE_RECORD_ADD
      | PermissionKey.TABLE_RECORD_DELETE;
    user?: ({ id?: string; is_agent?: boolean } & Record<string, any>) | null;
  },
) {
  const { modelId, permission: permissionKey, user } = params;

  const isSharedForm = context.access_source === NcAccessSource.SHARED_FORM;

  if (!isSharedForm) {
    if (!user?.id) return;
    if (isServiceUser(user, TRUSTED_SERVICE_USERS)) return;
  }

  // Read through the (cached) list rather than `context.permissions`, which can
  // belong to another base when a context is copied across bases.
  const permissions = await Permission.list(context, context.base_id);

  const grant = permissions.find(
    (p) =>
      p.entity === PermissionEntity.TABLE &&
      p.entity_id === modelId &&
      p.permission === permissionKey,
  );

  if (!grant) return;

  const forbidden = () =>
    NcError.get(context).forbidden(FORBIDDEN_MESSAGE[permissionKey]);

  if (isSharedForm) {
    if (grant.enforce_for_form) forbidden();
    return;
  }

  if (isServiceUser(user, AUTOMATION_SERVICE_USERS)) {
    if (grant.enforce_for_automation) forbidden();
    return;
  }

  const role = getStandingRole(user);

  const allowed = await Permission.isAllowed(context, grant, {
    id: user.id,
    role,
    is_agent: user.is_agent,
  });

  if (!allowed) forbidden();
}
