import {
  evaluatePermission,
  matchesTeamSubjectByPaths,
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  PermissionRole,
  PermissionRoleMap,
  SubjectType,
} from 'nocodb-sdk';
import type {
  ProjectRoles,
  SubjectHierarchyScope,
  WorkspaceUserRoles,
} from 'nocodb-sdk';
import type { NcContext } from '~/interface/config';
import Noco from '~/Noco';
import NocoCache from '~/cache/NocoCache';
import { CacheDelDirection, CacheScope, MetaTable } from '~/utils/globals';

type PermissionSubjectRecord = {
  type: 'user' | 'team' | 'agent' | string;
  id: string;
  hierarchy_scope?: SubjectHierarchyScope;
};

export default class Permission {
  id: string;
  fk_workspace_id: string;
  base_id: string;
  entity: PermissionEntity;
  entity_id: string;
  permission: PermissionKey;
  created_by: string;
  enforce_for_form: boolean;
  enforce_for_automation: boolean;
  granted_type: PermissionGrantedType;
  granted_role: PermissionRole;
  subjects?: PermissionSubjectRecord[];

  constructor(permission: Partial<Permission>) {
    Object.assign(this, permission);
  }

  static async list(
    context: NcContext,
    baseId: string = context.base_id,
    ncMeta = Noco.ncMeta,
  ): Promise<Permission[]> {
    const cachedList = await NocoCache.getList(context, CacheScope.PERMISSION, [
      baseId,
    ]);
    let { list: data } = cachedList;
    const { isNoneList } = cachedList;

    if (!isNoneList && !data.length) {
      const rows = await ncMeta.metaList2(
        context.workspace_id,
        baseId,
        MetaTable.PERMISSIONS,
      );

      if (!rows.length) {
        await NocoCache.setList(context, CacheScope.PERMISSION, [baseId], []);
        data = [];
      } else {
        const subjectRows = await ncMeta.metaList2(
          context.workspace_id,
          baseId,
          MetaTable.PERMISSION_SUBJECTS,
        );

        const subjectsByPermission = new Map<
          string,
          PermissionSubjectRecord[]
        >();
        for (const subject of subjectRows) {
          const subjects =
            subjectsByPermission.get(subject.fk_permission_id) ?? [];
          subjects.push({
            type: subject.subject_type,
            id: subject.subject_id,
            ...(subject.hierarchy_scope
              ? { hierarchy_scope: subject.hierarchy_scope }
              : {}),
          });
          subjectsByPermission.set(subject.fk_permission_id, subjects);
        }

        data = rows.map((row) => ({
          ...row,
          enforce_for_form: !!row.enforce_for_form,
          enforce_for_automation: !!row.enforce_for_automation,
          subjects: subjectsByPermission.get(row.id) ?? [],
        }));

        await NocoCache.setList(
          context,
          CacheScope.PERMISSION,
          [baseId],
          data,
          ['id'],
        );
      }
    }

    return data.map(
      (permission) =>
        new Permission({
          ...permission,
          enforce_for_form: !!permission.enforce_for_form,
          enforce_for_automation: !!permission.enforce_for_automation,
          subjects: permission.subjects ?? [],
        }),
    );
  }

  static async get(
    context: NcContext,
    permissionId: string,
    ncMeta = Noco.ncMeta,
  ): Promise<Permission | null> {
    const permissions = await this.list(context, context.base_id, ncMeta);
    return (
      permissions.find((permission) => permission.id === permissionId) ?? null
    );
  }

  /**
   * Create or replace the single grant for `(entity, entity_id, permission)`.
   * Subject rows are replaced atomically with the grant.
   */
  static async set(
    context: NcContext,
    body: {
      entity: PermissionEntity;
      entity_id: string;
      permission: PermissionKey;
      granted_type: PermissionGrantedType;
      granted_role?: PermissionRole | null;
      subjects?: PermissionSubjectRecord[];
      enforce_for_form?: boolean;
      enforce_for_automation?: boolean;
      created_by?: string;
    },
    ncMeta = Noco.ncMeta,
  ): Promise<Permission> {
    this.validateGrant(body);

    const baseId = context.base_id;
    const trx = await ncMeta.startTransaction();

    try {
      const existing = await trx.metaGet2(
        context.workspace_id,
        baseId,
        MetaTable.PERMISSIONS,
        {
          entity: body.entity,
          entity_id: body.entity_id,
          permission: body.permission,
        },
      );

      const grant = {
        granted_type: body.granted_type,
        granted_role:
          body.granted_type === PermissionGrantedType.ROLE
            ? body.granted_role
            : null,
        enforce_for_form: body.enforce_for_form ?? true,
        enforce_for_automation: body.enforce_for_automation ?? true,
        created_by: body.created_by ?? existing?.created_by ?? null,
      };

      let permissionId: string;

      if (existing) {
        permissionId = existing.id;
        await trx.metaUpdate(
          context.workspace_id,
          baseId,
          MetaTable.PERMISSIONS,
          grant,
          { id: permissionId },
        );
        await trx.metaDelete(
          context.workspace_id,
          baseId,
          MetaTable.PERMISSION_SUBJECTS,
          { fk_permission_id: permissionId },
        );
      } else {
        const inserted = await trx.metaInsert2(
          context.workspace_id,
          baseId,
          MetaTable.PERMISSIONS,
          {
            entity: body.entity,
            entity_id: body.entity_id,
            permission: body.permission,
            ...grant,
          },
        );
        permissionId = inserted.id;
      }

      if (
        body.granted_type === PermissionGrantedType.USER &&
        body.subjects?.length
      ) {
        const seen = new Set<string>();
        for (const subject of body.subjects) {
          const key = `${subject.type}:${subject.id}`;
          if (seen.has(key)) continue;
          seen.add(key);

          await trx.metaInsert2(
            context.workspace_id,
            baseId,
            MetaTable.PERMISSION_SUBJECTS,
            {
              fk_permission_id: permissionId,
              subject_type: subject.type,
              subject_id: subject.id,
              hierarchy_scope:
                subject.type === SubjectType.TEAM
                  ? subject.hierarchy_scope ?? 'self_and_descendants'
                  : null,
            },
            // nc_permission_subjects has no `id` column; it is keyed by
            // (base_id, fk_permission_id, subject_type, subject_id).
            true,
          );
        }
      }

      await trx.commit();
      await this.invalidate(context, baseId);

      const permission = await this.get(context, permissionId, ncMeta);
      if (!permission) {
        throw new Error('Permission was not saved');
      }
      return permission;
    } catch (e) {
      await trx.rollback(e);
      throw e;
    }
  }

  static async delete(
    context: NcContext,
    permissionId: string,
    ncMeta = Noco.ncMeta,
  ): Promise<boolean> {
    const baseId = context.base_id;
    const trx = await ncMeta.startTransaction();

    try {
      const existing = await trx.metaGet2(
        context.workspace_id,
        baseId,
        MetaTable.PERMISSIONS,
        permissionId,
      );

      if (!existing) {
        await trx.rollback();
        return false;
      }

      await trx.metaDelete(
        context.workspace_id,
        baseId,
        MetaTable.PERMISSION_SUBJECTS,
        { fk_permission_id: permissionId },
      );
      await trx.metaDelete(
        context.workspace_id,
        baseId,
        MetaTable.PERMISSIONS,
        permissionId,
      );

      await trx.commit();
      await this.invalidate(context, baseId);
      return true;
    } catch (e) {
      await trx.rollback(e);
      throw e;
    }
  }

  static async deleteByBaseId(
    context: NcContext,
    baseId: string,
    ncMeta = Noco.ncMeta,
  ): Promise<void> {
    const rows = await ncMeta.metaList2(
      context.workspace_id,
      baseId,
      MetaTable.PERMISSIONS,
    );

    for (const row of rows) {
      await this.delete({ ...context, base_id: baseId }, row.id, ncMeta);
    }
  }

  /**
   * Whether the caller's grant allows the action.
   *
   * Role grants use the shared `evaluatePermission`; user grants match the
   * caller's id (and type — an agent id never satisfies a user grant). Team
   * subjects are resolved from `user.teams` when the caller provides them,
   * otherwise from principal assignments (team support is optional in OSS).
   */
  static async isAllowed(
    context: NcContext,
    permissionObj: Permission | null | undefined,
    user: {
      id: string;
      role: ProjectRoles | WorkspaceUserRoles;
      is_agent?: boolean;
      teams?: { team_id: string; path: string }[];
    },
    ncMeta = Noco.ncMeta,
  ): Promise<boolean> {
    // Intentionally fail-open: no grant means the default applies, and the route
    // ACL already decides who gets that. A caller with no id is the opposite:
    // it can never match a grant, so it fails closed.
    if (!permissionObj) return true;
    if (!user?.id) return false;

    if (permissionObj.granted_type === PermissionGrantedType.NOBODY) {
      return false;
    }

    const subjectType = user.is_agent ? SubjectType.AGENT : SubjectType.USER;
    const permissionRole = this.mapPermissionRole(user.role);

    let matchedTeamSubject = false;
    if (
      permissionObj.granted_type === PermissionGrantedType.USER &&
      !user.is_agent
    ) {
      const teamSubjects = (permissionObj.subjects ?? []).filter(
        (subject) => subject.type === SubjectType.TEAM,
      );

      if (teamSubjects.length) {
        const directTeams =
          user.teams ?? (await this.resolveUserTeams(context, user.id, ncMeta));
        matchedTeamSubject = teamSubjects.some((subject) =>
          matchesTeamSubjectByPaths(subject, directTeams),
        );
      }
    }

    return evaluatePermission(
      {
        granted_type: permissionObj.granted_type,
        granted_role: permissionObj.granted_role,
        subjects: permissionObj.subjects,
      },
      {
        userId: user.id,
        subjectType,
        permissionRole,
        matchedTeamSubject,
      },
    );
  }

  private static mapPermissionRole(
    role: ProjectRoles | WorkspaceUserRoles | PermissionRole | string,
  ): PermissionRole | undefined {
    if (!role) return undefined;

    const mapped = PermissionRoleMap[role as keyof typeof PermissionRoleMap];
    if (mapped) return mapped;

    if (Object.values(PermissionRole).includes(role as PermissionRole)) {
      return role as PermissionRole;
    }

    return undefined;
  }

  private static async resolveUserTeams(
    context: NcContext,
    userId: string,
    ncMeta = Noco.ncMeta,
  ): Promise<{ team_id: string; path: string }[]> {
    try {
      const assignments = await ncMeta
        .knexConnection(MetaTable.PRINCIPAL_ASSIGNMENTS)
        .where({
          principal_type: 'user',
          principal_ref_id: userId,
          resource_type: 'team',
        })
        .where((builder) =>
          builder.whereNull('deleted').orWhere('deleted', false),
        );

      const teamIds = [...new Set(assignments.map((row) => row.resource_id))];
      if (!teamIds.length) return [];

      const teams = await ncMeta
        .knexConnection(MetaTable.TEAMS)
        .whereIn('id', teamIds)
        .where((builder) =>
          builder.whereNull('deleted').orWhere('deleted', false),
        );

      return teams.map((team) => ({
        team_id: team.id,
        path: team.path ?? `/${team.id}`,
      }));
    } catch {
      // Team tables are only present on installations with team support. A
      // missing/unsupported table simply means no team match.
      return [];
    }
  }

  private static validateGrant(body: {
    entity: PermissionEntity;
    permission: PermissionKey;
    granted_type: PermissionGrantedType;
    granted_role?: PermissionRole | null;
    subjects?: PermissionSubjectRecord[];
  }): void {
    const tablePermissions: string[] = [
      PermissionKey.TABLE_VISIBILITY,
      PermissionKey.TABLE_RECORD_ADD,
      PermissionKey.TABLE_RECORD_DELETE,
      PermissionKey.TABLE_DATA_DOWNLOAD,
    ];

    if (body.entity === PermissionEntity.TABLE) {
      if (!tablePermissions.includes(body.permission)) {
        throw new Error(
          `Permission ${body.permission} is not a table permission`,
        );
      }
    } else if (body.entity === PermissionEntity.FIELD) {
      if (body.permission !== PermissionKey.RECORD_FIELD_EDIT) {
        throw new Error(
          `Permission ${body.permission} is not a field permission`,
        );
      }
    } else {
      throw new Error(`Unsupported permission entity ${body.entity}`);
    }

    if (body.granted_type === PermissionGrantedType.ROLE) {
      if (!body.granted_role) {
        throw new Error('granted_role is required for role grants');
      }
      if (body.subjects?.length) {
        throw new Error('subjects are only valid for user grants');
      }
    } else if (body.granted_type === PermissionGrantedType.USER) {
      if (!body.subjects?.length) {
        throw new Error('subjects are required for user grants');
      }
      if (body.granted_role) {
        throw new Error('granted_role is only valid for role grants');
      }
    } else if (body.granted_type === PermissionGrantedType.NOBODY) {
      if (body.granted_role || body.subjects?.length) {
        throw new Error('nobody grants cannot have a role or subjects');
      }
    } else {
      throw new Error(`Unsupported granted_type ${body.granted_type}`);
    }
  }

  private static async invalidate(
    context: NcContext,
    baseId: string,
  ): Promise<void> {
    context.permissions = undefined;
    await NocoCache.deepDel(
      context,
      `${CacheScope.PERMISSION}:${baseId}:list`,
      CacheDelDirection.PARENT_TO_CHILD,
    );
  }
}
