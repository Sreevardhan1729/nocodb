import {
  OrgUserRoles,
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  PermissionRole,
  ProjectRoles,
  SubjectType,
} from 'nocodb-sdk';
import type { NcContext, NcRequest } from '~/interface/config';
import { BaseUser, Column, Model, Permission } from '~/models';
import rolePermissions from '~/utils/acl';
import { roleAllowsPermission } from '~/helpers/roleAllowsPermission';
import { PermissionsV3Service } from './permissions-v3.service';

jest.mock('~/Noco', () => ({ __esModule: true, default: {} }));

jest.mock('~/helpers/catchError', () => {
  const fail = (message: string) => {
    throw new Error(message);
  };
  const error = {
    badRequest: fail,
    forbidden: fail,
    notFound: fail,
    tableNotFound: (id: string) => fail(`Table '${id}' not found`),
    fieldNotFound: (id: string) => fail(`Field '${id}' not found`),
    genericNotFound: fail,
    ajvValidationError: ({ message }: { message: string }) => fail(message),
  };
  return { NcError: { get: () => error, ...error } };
});

jest.mock('~/helpers', () => ({
  validatePayload: jest.requireActual('~/helpers/apiHelpers').validatePayload,
}));

jest.mock('~/models', () => ({
  Permission: jest.requireActual('~/models/Permission').default,
  BaseUser: { getUsersList: jest.fn() },
  Column: { get: jest.fn() },
  Model: { get: jest.fn() },
}));

const context = { workspace_id: 'workspace', base_id: 'base' } as NcContext;

const reqAs = (role: ProjectRoles) =>
  ({ user: { id: `${role}-id`, base_roles: { [role]: true } } } as NcRequest);

const service = new PermissionsV3Service();

const stored = (overrides: Partial<Permission> = {}) =>
  new Permission({
    id: 'permission-1',
    entity: PermissionEntity.TABLE,
    entity_id: 'table-1',
    permission: PermissionKey.TABLE_RECORD_ADD,
    granted_type: PermissionGrantedType.ROLE,
    granted_role: PermissionRole.EDITOR,
    enforce_for_form: true,
    enforce_for_automation: true,
    subjects: [],
    ...overrides,
  });

const body = (overrides: Record<string, any> = {}) => ({
  entity: 'table' as const,
  entity_id: 'table-1',
  permission: PermissionKey.TABLE_RECORD_ADD as any,
  granted_type: 'role' as const,
  granted_role: 'editor' as const,
  ...overrides,
});

let setSpy: jest.SpyInstance;

beforeEach(() => {
  jest.restoreAllMocks();
  (Model.get as jest.Mock).mockReset().mockResolvedValue({
    id: 'table-1',
    base_id: 'base',
    getColumns: async () => [{ id: 'field-1' }],
  });
  (Column.get as jest.Mock)
    .mockReset()
    .mockResolvedValue({ id: 'field-1', fk_model_id: 'table-1' });
  (BaseUser.getUsersList as jest.Mock).mockReset().mockResolvedValue([
    { id: 'user-1', email: 'ana@example.com' },
    { id: 'user-2', email: 'bo@example.com' },
  ]);
  setSpy = jest
    .spyOn(Permission, 'set')
    .mockImplementation(async (_ctx, input) => stored(input as any));
});

describe('ACL', () => {
  it.each([['permissionList'], ['permissionSet'], ['permissionDelete']])(
    '%s is creator and owner only',
    (operation) => {
      const allowed = (role: ProjectRoles) =>
        roleAllowsPermission(rolePermissions[role], operation);

      expect(allowed(ProjectRoles.OWNER)).toBe(true);
      expect(allowed(ProjectRoles.CREATOR)).toBe(true);
      expect(allowed(ProjectRoles.EDITOR)).toBe(false);
      expect(allowed(ProjectRoles.COMMENTER)).toBe(false);
      expect(allowed(ProjectRoles.VIEWER)).toBe(false);
      expect(
        roleAllowsPermission(rolePermissions[OrgUserRoles.VIEWER], operation),
      ).toBe(false);
    },
  );
});

describe('permissionSet', () => {
  it('stores a role grant and returns it', async () => {
    const result = await service.permissionSet(context, {
      body: body(),
      req: reqAs(ProjectRoles.CREATOR),
    });

    expect(setSpy).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        entity: 'table',
        entity_id: 'table-1',
        permission: PermissionKey.TABLE_RECORD_ADD,
        granted_type: 'role',
        granted_role: 'editor',
        created_by: `${ProjectRoles.CREATOR}-id`,
      }),
    );
    expect(result).toMatchObject({
      id: 'permission-1',
      granted_role: 'editor',
      subjects: [],
    });
  });

  it('resolves user subjects by id and email', async () => {
    await service.permissionSet(context, {
      body: body({
        granted_type: 'user',
        granted_role: undefined,
        subjects: [
          { type: 'user', id: 'user-1' },
          { type: 'user', email: 'BO@example.com' },
        ],
      }),
      req: reqAs(ProjectRoles.CREATOR),
    });

    expect(setSpy.mock.calls[0][1].subjects).toEqual([
      { type: SubjectType.USER, id: 'user-1' },
      { type: SubjectType.USER, id: 'user-2' },
    ]);
  });

  it('rejects users who are not base members', async () => {
    await expect(
      service.permissionSet(context, {
        body: body({
          granted_type: 'user',
          granted_role: undefined,
          subjects: [{ type: 'user', id: 'stranger' }],
        }),
        req: reqAs(ProjectRoles.CREATOR),
      }),
    ).rejects.toThrow('is not a member of this base');
    expect(setSpy).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a role grant without a role',
      { granted_role: undefined },
      'granted_role is required',
    ],
    [
      'a user grant without subjects',
      { granted_type: 'user', granted_role: undefined },
      'subjects are required',
    ],
    [
      'a role on a nobody grant',
      { granted_type: 'nobody' },
      'granted_role is only allowed',
    ],
    [
      'subjects on a role grant',
      { subjects: [{ type: 'user', id: 'user-1' }] },
      'subjects are only allowed',
    ],
    [
      'a table key on a field',
      { entity: 'field', entity_id: 'field-1' },
      'cannot be set on a field',
    ],
    [
      'a field key on a table',
      { permission: PermissionKey.RECORD_FIELD_EDIT },
      'cannot be set on a table',
    ],
    ['an unknown permission', { permission: 'NOPE' }, ''],
  ])('rejects %s', async (_name, overrides, message) => {
    await expect(
      service.permissionSet(context, {
        body: body(overrides),
        req: reqAs(ProjectRoles.OWNER),
      }),
    ).rejects.toThrow(message);
    expect(setSpy).not.toHaveBeenCalled();
  });

  it('rejects a field grant, which nothing enforces yet', async () => {
    await expect(
      service.permissionSet(context, {
        body: body({
          entity: 'field',
          entity_id: 'field-1',
          permission: PermissionKey.RECORD_FIELD_EDIT,
        }),
        req: reqAs(ProjectRoles.OWNER),
      }),
    ).rejects.toThrow('not enforced yet');
    expect(setSpy).not.toHaveBeenCalled();
  });

  it('rejects a table from another base', async () => {
    (Model.get as jest.Mock).mockResolvedValue({
      id: 'table-1',
      base_id: 'other-base',
    });

    await expect(
      service.permissionSet(context, {
        body: body(),
        req: reqAs(ProjectRoles.OWNER),
      }),
    ).rejects.toThrow("Table 'table-1' not found");
  });

  describe('TABLE_VISIBILITY', () => {
    const visibility = body({
      permission: PermissionKey.TABLE_VISIBILITY,
      granted_role: 'creator',
    });

    it('is owner-only', async () => {
      await expect(
        service.permissionSet(context, {
          body: visibility,
          req: reqAs(ProjectRoles.CREATOR),
        }),
      ).rejects.toThrow('Only base owners');
      expect(setSpy).not.toHaveBeenCalled();

      await expect(
        service.permissionSet(context, {
          body: visibility,
          req: reqAs(ProjectRoles.OWNER),
        }),
      ).resolves.toMatchObject({ permission: 'TABLE_VISIBILITY' });
    });
  });
});

describe('permissionDelete', () => {
  it('deletes a grant', async () => {
    jest.spyOn(Permission, 'get').mockResolvedValue(stored());
    const deleteSpy = jest.spyOn(Permission, 'delete').mockResolvedValue(true);

    await service.permissionDelete(context, {
      permissionId: 'permission-1',
      req: reqAs(ProjectRoles.CREATOR),
    });

    expect(deleteSpy).toHaveBeenCalledWith(context, 'permission-1');
  });

  it('404s on an unknown grant', async () => {
    jest.spyOn(Permission, 'get').mockResolvedValue(null);

    await expect(
      service.permissionDelete(context, {
        permissionId: 'missing',
        req: reqAs(ProjectRoles.OWNER),
      }),
    ).rejects.toThrow('Permission not found');
  });

  it('keeps visibility grants owner-only', async () => {
    jest
      .spyOn(Permission, 'get')
      .mockResolvedValue(
        stored({ permission: PermissionKey.TABLE_VISIBILITY }),
      );
    const deleteSpy = jest.spyOn(Permission, 'delete').mockResolvedValue(true);

    await expect(
      service.permissionDelete(context, {
        permissionId: 'permission-1',
        req: reqAs(ProjectRoles.CREATOR),
      }),
    ).rejects.toThrow('Only base owners');
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});

describe('permissionList', () => {
  const grants = [
    stored({ id: 'a', entity_id: 'table-1' }),
    stored({ id: 'b', entity_id: 'table-2' }),
    stored({
      id: 'c',
      entity: PermissionEntity.FIELD,
      entity_id: 'field-1',
      permission: PermissionKey.RECORD_FIELD_EDIT,
    }),
    stored({
      id: 'd',
      entity: PermissionEntity.FIELD,
      entity_id: 'field-9',
      permission: PermissionKey.RECORD_FIELD_EDIT,
    }),
  ];

  beforeEach(() => {
    jest.spyOn(Permission, 'list').mockResolvedValue(grants);
  });

  const ids = (result: { list: { id?: string }[] }) =>
    result.list.map((g) => g.id);

  it('lists every grant', async () => {
    expect(ids(await service.permissionList(context, {}))).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it('filters by entity', async () => {
    expect(
      ids(await service.permissionList(context, { entity: 'field' })),
    ).toEqual(['c', 'd']);
  });

  it('narrows to a table and its fields', async () => {
    expect(
      ids(await service.permissionList(context, { tableId: 'table-1' })),
    ).toEqual(['a', 'c']);
  });

  it('404s for a table outside the base', async () => {
    (Model.get as jest.Mock).mockResolvedValue(null);
    await expect(
      service.permissionList(context, { tableId: 'nope' }),
    ).rejects.toThrow("Table 'nope' not found");
  });
});
