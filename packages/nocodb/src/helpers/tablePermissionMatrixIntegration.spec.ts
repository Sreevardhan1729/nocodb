import {
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  PermissionRole,
  ProjectRoles,
  SubjectType,
} from 'nocodb-sdk';
import type { NcContext } from '~/interface/config';
import { Permission } from '~/models';
import { hasTableVisibilityAccess } from './tableHelpers';
import { assertTableDataDownloadAllowed } from './tableDataDownloadPermission';
import { assertTableRecordPermission } from './tableRecordPermission';

// The full table-permission matrix: every role against every kind of grant, on
// each of the four table permissions, through the gate that enforces it.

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

// Only the permission rules are under test; skip the ESM-only helpers the rest
// of tableHelpers pulls in.
jest.mock('~/helpers/columnHelpers', () => ({}));
jest.mock('~/helpers/getUniqueName', () => ({}));
jest.mock('~/helpers/displayValueCycle', () => ({}));
jest.mock('~/helpers/accessSource', () => ({}));
jest.mock('~/utils/nc-config', () => ({ DriverClient: {} }));
jest.mock('~/utils', () => ({ isEE: false }));

jest.mock('~/models', () => ({
  Permission: jest.requireActual('~/models/Permission').default,
  Column: {},
  Model: {},
  ModelRoleVisibility: {},
  User: {},
  View: {},
}));

const TABLE_ID = 'table-1';

const context = { workspace_id: 'workspace', base_id: 'base' } as NcContext;

const actor = (role: ProjectRoles, id = `${role}-id`) => ({
  id,
  base_roles: { [role]: true },
});

const ACTORS = {
  owner: actor(ProjectRoles.OWNER),
  creator: actor(ProjectRoles.CREATOR),
  editor: actor(ProjectRoles.EDITOR),
  commenter: actor(ProjectRoles.COMMENTER),
  viewer: actor(ProjectRoles.VIEWER),
  // a viewer named in a user grant, and a creator left out of one
  listed: actor(ProjectRoles.VIEWER, 'listed-id'),
  unlisted: actor(ProjectRoles.CREATOR, 'unlisted-id'),
};

type ActorName = keyof typeof ACTORS;

const ALL: ActorName[] = Object.keys(ACTORS) as ActorName[];

const grantOf = (key: PermissionKey, overrides: Partial<Permission>) =>
  new Permission({
    entity: PermissionEntity.TABLE,
    entity_id: TABLE_ID,
    permission: key,
    enforce_for_form: true,
    enforce_for_automation: true,
    subjects: [],
    ...overrides,
  });

// Who passes each kind of grant. Owners bypass only table visibility (see
// OWNER_BOUND below); the data gates bind them like anyone else.
const GRANTS: Record<
  string,
  { overrides?: Partial<Permission>; allowed: ActorName[] }
> = {
  'no grant': { allowed: ALL },
  'editors & up': {
    overrides: {
      granted_type: PermissionGrantedType.ROLE,
      granted_role: PermissionRole.EDITOR,
    },
    allowed: ['owner', 'creator', 'editor', 'unlisted'],
  },
  'creators & up': {
    overrides: {
      granted_type: PermissionGrantedType.ROLE,
      granted_role: PermissionRole.CREATOR,
    },
    allowed: ['owner', 'creator', 'unlisted'],
  },
  'specific users': {
    overrides: {
      granted_type: PermissionGrantedType.USER,
      subjects: [{ type: SubjectType.USER, id: 'listed-id' }],
    },
    allowed: ['owner', 'listed'],
  },
  nobody: {
    overrides: { granted_type: PermissionGrantedType.NOBODY },
    allowed: [],
  },
};

// Visibility stays open to owners: hiding a table from the one person who
// manages its permissions would leave nobody able to reach it.
const OWNER_BOUND = (gateName: string) => gateName !== 'TABLE_VISIBILITY';

const expectedAllowed = (
  gateName: string,
  grantName: string,
  allowed: ActorName[],
) => {
  if (OWNER_BOUND(gateName)) {
    return grantName === 'specific users'
      ? allowed.filter((a) => a !== 'owner')
      : allowed;
  }
  return grantName === 'nobody' || grantName === 'specific users'
    ? [...allowed, 'owner']
    : allowed;
};

const passes = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return true;
  } catch {
    return false;
  }
};

const GATES: Record<
  string,
  {
    key: PermissionKey;
    check: (user: any, grants: Permission[]) => Promise<boolean>;
  }
> = {
  TABLE_VISIBILITY: {
    key: PermissionKey.TABLE_VISIBILITY,
    check: (user, grants) =>
      hasTableVisibilityAccess(context, TABLE_ID, user, grants),
  },
  TABLE_RECORD_ADD: {
    key: PermissionKey.TABLE_RECORD_ADD,
    check: (user) =>
      passes(() =>
        assertTableRecordPermission(context, {
          modelId: TABLE_ID,
          permission: PermissionKey.TABLE_RECORD_ADD,
          user,
        }),
      ),
  },
  TABLE_RECORD_DELETE: {
    key: PermissionKey.TABLE_RECORD_DELETE,
    check: (user) =>
      passes(() =>
        assertTableRecordPermission(context, {
          modelId: TABLE_ID,
          permission: PermissionKey.TABLE_RECORD_DELETE,
          user,
        }),
      ),
  },
  TABLE_DATA_DOWNLOAD: {
    key: PermissionKey.TABLE_DATA_DOWNLOAD,
    check: (user) =>
      passes(() =>
        assertTableDataDownloadAllowed(context, { modelId: TABLE_ID, user }),
      ),
  },
};

describe.each(Object.entries(GATES))('%s', (_name, gate) => {
  describe.each(Object.entries(GRANTS))('%s', (grantName, grant) => {
    it.each(ALL)('%s', async (name) => {
      const grants = grant.overrides
        ? [grantOf(gate.key, grant.overrides)]
        : [];
      jest.spyOn(Permission, 'list').mockResolvedValue(grants);

      await expect(gate.check(ACTORS[name], grants)).resolves.toBe(
        expectedAllowed(_name, grantName, grant.allowed).includes(name),
      );
    });
  });
});

describe('grants on other tables or permissions', () => {
  it.each(Object.entries(GATES))(
    '%s is untouched by them',
    async (_n, gate) => {
      const others = [
        grantOf(gate.key, {
          entity_id: 'other-table',
          granted_type: PermissionGrantedType.NOBODY,
        }),
        grantOf(
          gate.key === PermissionKey.TABLE_RECORD_ADD
            ? PermissionKey.TABLE_RECORD_DELETE
            : PermissionKey.TABLE_RECORD_ADD,
          { granted_type: PermissionGrantedType.NOBODY },
        ),
      ];
      jest.spyOn(Permission, 'list').mockResolvedValue(others);

      await expect(gate.check(ACTORS.viewer, others)).resolves.toBe(true);
    },
  );
});
