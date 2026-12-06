import { PermissionGrantedType, SubjectType } from 'nocodb-sdk';
import type { Logger } from '@nestjs/common';
import type { NcContext } from '~/interface/config';
import { BaseUser, Permission } from '~/models';
import { MetaTable } from '~/utils/globals';
import Noco from '~/Noco';

type ExportedSubject = {
  type: string;
  id?: string;
  email?: string;
  hierarchy_scope?: 'self_only' | 'self_and_descendants';
};

type ExportedPermission = {
  entity: string;
  entity_id: string;
  permission: string;
  granted_type: PermissionGrantedType;
  granted_role?: string | null;
  enforce_for_form?: boolean;
  enforce_for_automation?: boolean;
  subjects?: ExportedSubject[];
};

/**
 * Recreates exported table/field grants in the target base.
 *
 * - Table and field ids are remapped through `getIdOrExternalId`; a grant whose
 *   entity did not come across (a dropped field, say) is skipped.
 * - User subjects resolve by id, then by email, against the target workspace's
 *   users, because ids mean nothing on another instance. Team subjects must
 *   still exist.
 * - A subject that cannot be resolved is never granted anything. Dropping the
 *   whole grant would open the table up, so when no subject of a user grant
 *   resolves it lands as "nobody" instead, and the loss is logged.
 */
export async function importTablePermissions(
  context: NcContext,
  param: {
    permissions: ExportedPermission[];
    getIdOrExternalId: (id: string) => string | undefined;
    createdBy?: string;
    logger?: Logger;
  },
) {
  const { permissions, getIdOrExternalId, createdBy, logger } = param;

  if (!permissions?.length) return;

  const users = permissions.some((p) =>
    p.subjects?.some((s) => s.type === SubjectType.USER),
  )
    ? await BaseUser.getUsersList(context, { base_id: context.base_id })
    : [];

  const resolveSubject = async (subject: ExportedSubject) => {
    if (subject.type === SubjectType.USER) {
      const user =
        users.find((u) => subject.id && u.id === subject.id) ??
        users.find(
          (u) =>
            subject.email &&
            u.email?.toLowerCase() === subject.email.toLowerCase(),
        );

      return user ? { type: SubjectType.USER, id: user.id } : undefined;
    }

    if (subject.type === SubjectType.TEAM && subject.id) {
      const team = await Noco.ncMeta
        .knexConnection(MetaTable.TEAMS)
        .where({ id: subject.id })
        .where((builder) =>
          builder.whereNull('deleted').orWhere('deleted', false),
        )
        .first();

      return team
        ? {
            type: SubjectType.TEAM,
            id: team.id,
            ...(subject.hierarchy_scope
              ? { hierarchy_scope: subject.hierarchy_scope }
              : {}),
          }
        : undefined;
    }

    return undefined;
  };

  let unresolvedSubjects = 0;
  let skippedGrants = 0;

  for (const exported of permissions) {
    const entityId = getIdOrExternalId(exported.entity_id);

    if (!entityId) {
      skippedGrants++;
      continue;
    }

    let grantedType = exported.granted_type;
    let subjects: Awaited<ReturnType<typeof resolveSubject>>[] = [];

    if (grantedType === PermissionGrantedType.USER) {
      for (const subject of exported.subjects ?? []) {
        const resolved = await resolveSubject(subject);

        if (resolved) subjects.push(resolved);
        else unresolvedSubjects++;
      }

      if (!subjects.length) grantedType = PermissionGrantedType.NOBODY;
    } else {
      subjects = [];
    }

    try {
      await Permission.set(context, {
        entity: exported.entity as any,
        entity_id: entityId,
        permission: exported.permission as any,
        granted_type: grantedType,
        granted_role:
          grantedType === PermissionGrantedType.ROLE
            ? (exported.granted_role as any)
            : null,
        subjects: subjects.length ? (subjects as any) : undefined,
        enforce_for_form: exported.enforce_for_form,
        enforce_for_automation: exported.enforce_for_automation,
        created_by: createdBy,
      });
    } catch (e) {
      skippedGrants++;
      logger?.warn(
        `Skipped importing ${exported.permission} grant on ${exported.entity} ${exported.entity_id}: ${e.message}`,
      );
    }
  }

  if (unresolvedSubjects || skippedGrants) {
    logger?.warn(
      `Imported permissions into base ${context.base_id}: ${unresolvedSubjects} subject(s) could not be matched to a user or team and were not granted access, ${skippedGrants} grant(s) skipped`,
    );
  }
}
