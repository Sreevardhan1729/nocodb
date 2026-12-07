import {
  NcAccessSource,
  NOCO_SERVICE_USERS,
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  PermissionRole,
  ProjectRoles,
  SubjectType,
} from 'nocodb-sdk';
import type { NcContext } from '~/interface/config';
import { Permission } from '~/models';
import { assertTableRecordPermission } from './tableRecordPermission';

jest.mock('~/Noco', () => ({ __esModule: true, default: {} }));

jest.mock('~/helpers/catchError', () => ({
  NcError: {
    get: () => ({
      forbidden: (message: string) => {
        throw new Error(message);
      },
    }),
  },
}));

jest.mock('~/models', () => ({
  Permission: jest.requireActual('~/models/Permission').default,
}));

const TABLE_ID = 'table-1';

const baseContext = { workspace_id: 'workspace', base_id: 'base' } as NcContext;

const userWithRole = (role: ProjectRoles, id = `${role}-user`) => ({
  id,
  base_roles: { [role]: true },
});

function grant(overrides: Partial<Permission> = {}): Permission {
  return new Permission({
    entity: PermissionEntity.TABLE,
    entity_id: TABLE_ID,
    permission: PermissionKey.TABLE_RECORD_ADD,
    granted_type: PermissionGrantedType.ROLE,
    granted_role: PermissionRole.CREATOR,
    enforce_for_form: true,
    enforce_for_automation: true,
    subjects: [],
    ...overrides,
  });
}

const check = (
  user: any,
  context: NcContext = baseContext,
  permission:
    | PermissionKey.TABLE_RECORD_ADD
    | PermissionKey.TABLE_RECORD_DELETE = PermissionKey.TABLE_RECORD_ADD,
) =>
  assertTableRecordPermission(context, {
    modelId: TABLE_ID,
    permission,
    user,
  });

beforeEach(() => {
  jest.restoreAllMocks();
});

const withGrants = (...grants: Permission[]) =>
  jest.spyOn(Permission, 'list').mockResolvedValue(grants);

describe('assertTableRecordPermission', () => {
  it('allows when the table has no grant', async () => {
    withGrants();
    await expect(
      check(userWithRole(ProjectRoles.EDITOR)),
    ).resolves.toBeUndefined();
  });

  it('ignores grants for other tables and permissions', async () => {
    withGrants(
      grant({ entity_id: 'other-table' }),
      grant({ permission: PermissionKey.TABLE_RECORD_DELETE }),
    );
    await expect(
      check(userWithRole(ProjectRoles.EDITOR)),
    ).resolves.toBeUndefined();
  });

  it('applies role power for role grants', async () => {
    withGrants(grant({ granted_role: PermissionRole.CREATOR }));

    await expect(
      check(userWithRole(ProjectRoles.CREATOR)),
    ).resolves.toBeUndefined();
    await expect(check(userWithRole(ProjectRoles.EDITOR))).rejects.toThrow(
      'You do not have permission to create records in this table',
    );
  });

  it('uses the delete message for delete grants', async () => {
    withGrants(
      grant({
        permission: PermissionKey.TABLE_RECORD_DELETE,
        granted_type: PermissionGrantedType.NOBODY,
        granted_role: null,
      }),
    );

    await expect(
      check(
        userWithRole(ProjectRoles.CREATOR),
        baseContext,
        PermissionKey.TABLE_RECORD_DELETE,
      ),
    ).rejects.toThrow(
      'You do not have permission to delete records from this table',
    );
  });

  it('only lets listed users through a user grant', async () => {
    withGrants(
      grant({
        granted_type: PermissionGrantedType.USER,
        granted_role: null,
        subjects: [{ type: SubjectType.USER, id: 'allowed' }],
      }),
    );

    await expect(
      check(userWithRole(ProjectRoles.EDITOR, 'allowed')),
    ).resolves.toBeUndefined();
    await expect(
      check(userWithRole(ProjectRoles.CREATOR, 'someone-else')),
    ).rejects.toThrow('You do not have permission');
  });

  it('binds base owners to a Nobody grant', async () => {
    withGrants(
      grant({
        granted_type: PermissionGrantedType.NOBODY,
        granted_role: null,
      }),
    );

    await expect(check(userWithRole(ProjectRoles.OWNER))).rejects.toThrow(
      'You do not have permission',
    );
    await expect(check(userWithRole(ProjectRoles.CREATOR))).rejects.toThrow(
      'You do not have permission',
    );
  });

  it('does not check calls with no acting user', async () => {
    const list = withGrants(
      grant({ granted_type: PermissionGrantedType.NOBODY }),
    );

    await expect(check(undefined)).resolves.toBeUndefined();
    expect(list).not.toHaveBeenCalled();
  });

  it('never checks trusted internal service users', async () => {
    withGrants(grant({ granted_type: PermissionGrantedType.NOBODY }));

    for (const key of [
      'SYSTEM_USER',
      'TRASH_CLEANUP_USER',
      'SNAPSHOT_USER',
      'SYNC_USER',
    ] as const) {
      await expect(check(NOCO_SERVICE_USERS[key])).resolves.toBeUndefined();
    }
  });

  describe('shared forms', () => {
    const formContext = {
      ...baseContext,
      access_source: NcAccessSource.SHARED_FORM,
    } as NcContext;

    it('fails closed when the grant is enforced for forms', async () => {
      withGrants(grant({ enforce_for_form: true }));
      await expect(
        check(NOCO_SERVICE_USERS.ANONYMOUS_USER, formContext),
      ).rejects.toThrow('You do not have permission');
      await expect(check(undefined, formContext)).rejects.toThrow(
        'You do not have permission',
      );
    });

    it('allows submissions when the grant is not enforced for forms', async () => {
      withGrants(grant({ enforce_for_form: false }));
      await expect(
        check(NOCO_SERVICE_USERS.ANONYMOUS_USER, formContext),
      ).resolves.toBeUndefined();
    });

    it('allows submissions when the table has no grant', async () => {
      withGrants();
      await expect(check(undefined, formContext)).resolves.toBeUndefined();
    });
  });

  describe('automation users', () => {
    it('follows enforce_for_automation', async () => {
      withGrants(grant({ enforce_for_automation: true }));
      await expect(check(NOCO_SERVICE_USERS.AUTOMATION_USER)).rejects.toThrow(
        'You do not have permission',
      );
      await expect(check(NOCO_SERVICE_USERS.WORKFLOW_USER)).rejects.toThrow(
        'You do not have permission',
      );

      withGrants(grant({ enforce_for_automation: false }));
      await expect(
        check(NOCO_SERVICE_USERS.AUTOMATION_USER),
      ).resolves.toBeUndefined();
      await expect(
        check(NOCO_SERVICE_USERS.WORKFLOW_USER),
      ).resolves.toBeUndefined();
    });
  });
});
