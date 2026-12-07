import { Injectable } from '@nestjs/common';
import {
  getStandingRole,
  NcApiVersion,
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  ProjectRoles,
  SubjectType,
} from 'nocodb-sdk';
import type {
  PermissionListV3Type,
  PermissionSetV3Type,
  PermissionV3Type,
} from 'nocodb-sdk';
import type { NcContext, NcRequest } from '~/interface/config';
import { BaseUser, Column, Model, Permission } from '~/models';
import { NcError } from '~/helpers/catchError';
import { validatePayload } from '~/helpers';
import { MetaTable } from '~/utils/globals';
import Noco from '~/Noco';

const TABLE_PERMISSION_KEYS: string[] = [
  PermissionKey.TABLE_VISIBILITY,
  PermissionKey.TABLE_RECORD_ADD,
  PermissionKey.TABLE_RECORD_DELETE,
  PermissionKey.TABLE_DATA_DOWNLOAD,
];

const V3_ENTITIES: string[] = [PermissionEntity.TABLE, PermissionEntity.FIELD];

type SubjectInput = NonNullable<PermissionSetV3Type['subjects']>[number];

@Injectable()
export class PermissionsV3Service {
  /** Grants in the base, optionally narrowed to one table (and its fields) or entity kind. */
  async permissionList(
    context: NcContext,
    param: { tableId?: string; entity?: string },
  ): Promise<PermissionListV3Type> {
    let grants = (await Permission.list(context, context.base_id)).filter((p) =>
      V3_ENTITIES.includes(p.entity),
    );

    if (param.entity) {
      grants = grants.filter((p) => p.entity === param.entity);
    }

    if (param.tableId) {
      const model = await this.getTable(context, param.tableId);
      const fieldIds = new Set(
        (await model.getColumns()).map((column) => column.id),
      );

      grants = grants.filter((p) =>
        p.entity === PermissionEntity.TABLE
          ? p.entity_id === model.id
          : fieldIds.has(p.entity_id),
      );
    }

    return { list: grants.map((grant) => this.toResponse(grant)) };
  }

  async permissionSet(
    context: NcContext,
    param: { body: PermissionSetV3Type; req: NcRequest },
  ): Promise<PermissionV3Type> {
    const { body, req } = param;

    validatePayload(
      'swagger-v3.json#/components/schemas/PermissionSet',
      body,
      true,
      { api_version: NcApiVersion.V3 },
    );

    this.validateShape(context, body);

    // Nothing reads a field grant yet, so storing one would report a lock that
    // is not applied. Existing grants can still be listed and deleted.
    if (body.entity === PermissionEntity.FIELD) {
      NcError.get(context).badRequest(
        'Field permissions are not enforced yet, so they cannot be set. Use the table permissions instead.',
      );
    }

    if (body.permission === PermissionKey.TABLE_VISIBILITY) {
      this.assertOwner(context, req);
    }

    await this.assertEntityInBase(context, body);

    const subjects =
      body.granted_type === PermissionGrantedType.USER
        ? await this.resolveSubjects(context, body.subjects)
        : undefined;

    const grant = await Permission.set(context, {
      entity: body.entity as PermissionEntity,
      entity_id: body.entity_id,
      permission: body.permission as PermissionKey,
      granted_type: body.granted_type as PermissionGrantedType,
      granted_role: body.granted_role as any,
      subjects,
      enforce_for_form: body.enforce_for_form,
      enforce_for_automation: body.enforce_for_automation,
      created_by: req.user?.id,
    });

    return this.toResponse(grant);
  }

  async permissionDelete(
    context: NcContext,
    param: { permissionId: string; req: NcRequest },
  ) {
    const grant = await Permission.get(context, param.permissionId);

    if (!grant || !V3_ENTITIES.includes(grant.entity)) {
      NcError.get(context).notFound('Permission not found');
    }

    // Removing a visibility grant widens access, so it is as restricted as setting one.
    if (grant.permission === PermissionKey.TABLE_VISIBILITY) {
      this.assertOwner(context, param.req);
    }

    await Permission.delete(context, grant.id);

    return {};
  }

  private toResponse(grant: Permission): PermissionV3Type {
    return {
      id: grant.id,
      entity: grant.entity as PermissionV3Type['entity'],
      entity_id: grant.entity_id,
      permission: grant.permission as PermissionV3Type['permission'],
      granted_type: grant.granted_type as PermissionV3Type['granted_type'],
      granted_role: grant.granted_role ?? null,
      subjects: (grant.subjects ?? []).map((subject) => ({
        type: subject.type as any,
        id: subject.id,
        ...(subject.type === SubjectType.TEAM && subject.hierarchy_scope
          ? { hierarchy_scope: subject.hierarchy_scope }
          : {}),
      })),
      enforce_for_automation: grant.enforce_for_automation,
      enforce_for_form: grant.enforce_for_form,
      created_by: grant.created_by,
    };
  }

  private validateShape(context: NcContext, body: PermissionSetV3Type) {
    const error = NcError.get(context);

    if (body.entity === PermissionEntity.TABLE) {
      if (!TABLE_PERMISSION_KEYS.includes(body.permission)) {
        error.badRequest(
          `Permission ${body.permission} cannot be set on a table`,
        );
      }
    } else if (body.permission !== PermissionKey.RECORD_FIELD_EDIT) {
      error.badRequest(
        `Permission ${body.permission} cannot be set on a field`,
      );
    }

    if (body.granted_type === PermissionGrantedType.ROLE) {
      if (!body.granted_role) {
        error.badRequest('granted_role is required when granted_type is role');
      }
    } else if (body.granted_role) {
      error.badRequest(
        'granted_role is only allowed when granted_type is role',
      );
    }

    if (body.granted_type === PermissionGrantedType.USER) {
      if (!body.subjects?.length) {
        error.badRequest('subjects are required when granted_type is user');
      }
    } else if (body.subjects?.length) {
      error.badRequest('subjects are only allowed when granted_type is user');
    }
  }

  /** `TABLE_VISIBILITY` is owner-only, whatever the route ACL lets through. */
  private assertOwner(context: NcContext, req: NcRequest) {
    if (getStandingRole(req.user) !== ProjectRoles.OWNER) {
      NcError.get(context).forbidden(
        'Only base owners can change table visibility',
      );
    }
  }

  private async getTable(context: NcContext, tableId: string) {
    const model = await Model.get(context, tableId);

    if (!model || model.base_id !== context.base_id) {
      NcError.get(context).tableNotFound(tableId);
    }

    return model;
  }

  private async assertEntityInBase(
    context: NcContext,
    body: PermissionSetV3Type,
  ) {
    if (body.entity === PermissionEntity.TABLE) {
      await this.getTable(context, body.entity_id);
      return;
    }

    const column = await Column.get(context, { colId: body.entity_id });

    if (!column) NcError.get(context).fieldNotFound(body.entity_id);

    await this.getTable(context, column.fk_model_id);
  }

  /** Turns `{ id }` / `{ email }` subjects into stored `{ type, id }` ones, rejecting strangers. */
  private async resolveSubjects(context: NcContext, subjects: SubjectInput[]) {
    const baseUsers = subjects.some((s) => s.type === SubjectType.USER)
      ? await BaseUser.getUsersList(context, {
          base_id: context.base_id,
          // Only users with an explicit membership row belong to the base.
          strict_in_record: true,
        })
      : [];

    const resolved: {
      type: SubjectType;
      id: string;
      hierarchy_scope?: SubjectInput['hierarchy_scope'];
    }[] = [];

    for (const subject of subjects) {
      if (subject.type === SubjectType.USER) {
        if (!subject.id && !subject.email) {
          NcError.get(context).badRequest(
            'A user subject needs an id or an email',
          );
        }

        const user = baseUsers.find((u) =>
          subject.id
            ? u.id === subject.id
            : u.email?.toLowerCase() === subject.email.toLowerCase(),
        );

        if (!user) {
          NcError.get(context).badRequest(
            `User ${subject.id ?? subject.email} is not a member of this base`,
          );
        }

        resolved.push({ type: SubjectType.USER, id: user.id });
      } else {
        if (!subject.id) {
          NcError.get(context).badRequest('A team subject needs an id');
        }

        const team = await Noco.ncMeta
          .knexConnection(MetaTable.TEAMS)
          .where({ id: subject.id })
          .where((builder) =>
            builder.whereNull('deleted').orWhere('deleted', false),
          )
          .first();

        if (!team) {
          NcError.get(context).badRequest(`Team ${subject.id} does not exist`);
        }

        resolved.push({
          type: SubjectType.TEAM,
          id: team.id,
          ...(subject.hierarchy_scope
            ? { hierarchy_scope: subject.hierarchy_scope }
            : {}),
        });
      }
    }

    return resolved;
  }
}
