import {
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  PermissionRole,
  ProjectRoles,
  SubjectType,
} from 'nocodb-sdk';
import type { NcContext } from '~/interface/config';
import NocoCache from '~/cache/NocoCache';
import { MetaTable } from '~/utils/globals';
import Permission from './Permission';

type Row = Record<string, any>;

class FakeMeta {
  private permissions: Row[] = [];
  private subjects: Row[] = [];
  private sequence = 0;

  async metaList2(
    workspaceId: string,
    baseId: string,
    target: string,
  ): Promise<Row[]> {
    return this.rows(target)
      .filter(
        (row) => row.base_id === baseId && row.fk_workspace_id === workspaceId,
      )
      .map((row) => ({ ...row }));
  }

  async metaGet2(
    workspaceId: string,
    baseId: string,
    target: string,
    idOrCondition: string | Row,
  ): Promise<Row | undefined> {
    return this.rows(target).find(
      (row) =>
        row.base_id === baseId &&
        row.fk_workspace_id === workspaceId &&
        this.matches(row, idOrCondition),
    );
  }

  async metaInsert2(
    workspaceId: string,
    baseId: string,
    target: string,
    data: Row,
    ignoreIdGeneration?: boolean,
  ): Promise<Row> {
    const row = {
      ...data,
      fk_workspace_id: workspaceId,
      base_id: baseId,
    };
    if (!ignoreIdGeneration) {
      row.id = data.id ?? `permission-${++this.sequence}`;
    }
    this.rows(target).push(row);
    return { ...row };
  }

  async metaUpdate(
    workspaceId: string,
    baseId: string,
    target: string,
    data: Row,
    idOrCondition: string | Row,
  ): Promise<void> {
    const row = this.rows(target).find(
      (candidate) =>
        candidate.base_id === baseId &&
        candidate.fk_workspace_id === workspaceId &&
        this.matches(candidate, idOrCondition),
    );
    if (row) Object.assign(row, data);
  }

  async metaDelete(
    workspaceId: string,
    baseId: string,
    target: string,
    idOrCondition: string | Row,
  ): Promise<void> {
    const table = this.rows(target);
    for (let i = table.length - 1; i >= 0; i--) {
      const row = table[i];
      if (
        row.base_id === baseId &&
        row.fk_workspace_id === workspaceId &&
        this.matches(row, idOrCondition)
      ) {
        table.splice(i, 1);
      }
    }
  }

  async startTransaction(): Promise<FakeMeta> {
    return this;
  }

  async commit(): Promise<void> {}
  async rollback(): Promise<void> {}

  /** Test helpers. */
  seedPermission(permission: Row): Row {
    const row = {
      id: permission.id ?? `seed-${++this.sequence}`,
      fk_workspace_id: 'workspace',
      base_id: 'base',
      ...permission,
    };
    this.permissions.push(row);
    return row;
  }

  seedSubject(subject: Row): Row {
    const row = {
      fk_workspace_id: 'workspace',
      base_id: 'base',
      ...subject,
    };
    this.subjects.push(row);
    return row;
  }

  clear(): void {
    this.permissions = [];
    this.subjects = [];
  }

  private rows(target: string): Row[] {
    if (target === MetaTable.PERMISSIONS) return this.permissions;
    if (target === MetaTable.PERMISSION_SUBJECTS) return this.subjects;
    throw new Error(`Unexpected meta table ${target}`);
  }

  private matches(row: Row, idOrCondition: string | Row): boolean {
    if (typeof idOrCondition === 'string') return row.id === idOrCondition;
    return Object.entries(idOrCondition).every(
      ([key, value]) => row[key] === value,
    );
  }
}

const fakeMeta = new FakeMeta();

jest.mock('~/Noco', () => ({
  __esModule: true,
  default: {},
}));

jest.mock('~/cache/NocoCache', () => ({
  __esModule: true,
  default: {
    getList: jest.fn(async () => ({ list: [], isNoneList: false })),
    setList: jest.fn(async () => true),
    deepDel: jest.fn(async () => true),
  },
}));

const context = {
  workspace_id: 'workspace',
  base_id: 'base',
} as NcContext;

const user = {
  id: 'user-1',
  role: ProjectRoles.EDITOR,
};

function grant(overrides: Partial<Permission> = {}): Permission {
  return new Permission({
    granted_type: PermissionGrantedType.ROLE,
    granted_role: PermissionRole.EDITOR,
    subjects: [],
    ...overrides,
  });
}

beforeEach(() => {
  fakeMeta.clear();
  jest.clearAllMocks();
  context.permissions = undefined;
});

describe('Permission.list', () => {
  it('returns an empty list when the base has no grants', async () => {
    await expect(
      Permission.list(context, 'base', fakeMeta as any),
    ).resolves.toEqual([]);

    expect(NocoCache.setList).toHaveBeenCalledWith(
      context,
      'permission',
      ['base'],
      [],
    );
  });

  it('hydrates subjects per grant', async () => {
    const row = fakeMeta.seedPermission({
      entity: PermissionEntity.TABLE,
      entity_id: 'table-1',
      permission: PermissionKey.TABLE_RECORD_ADD,
      granted_type: PermissionGrantedType.USER,
    });
    fakeMeta.seedSubject({
      fk_permission_id: row.id,
      subject_type: SubjectType.USER,
      subject_id: 'user-1',
    });
    fakeMeta.seedSubject({
      fk_permission_id: row.id,
      subject_type: SubjectType.TEAM,
      subject_id: 'team-1',
      hierarchy_scope: 'self_only',
    });

    const [permission] = await Permission.list(
      context,
      'base',
      fakeMeta as any,
    );

    expect(permission.subjects).toEqual([
      { type: SubjectType.USER, id: 'user-1' },
      {
        type: SubjectType.TEAM,
        id: 'team-1',
        hierarchy_scope: 'self_only',
      },
    ]);
  });
});

describe('Permission.set', () => {
  it('creates a grant and its subjects', async () => {
    const permission = await Permission.set(
      context,
      {
        entity: PermissionEntity.TABLE,
        entity_id: 'table-1',
        permission: PermissionKey.TABLE_RECORD_ADD,
        granted_type: PermissionGrantedType.USER,
        subjects: [
          { type: SubjectType.USER, id: 'user-1' },
          { type: SubjectType.USER, id: 'user-1' },
          { type: SubjectType.TEAM, id: 'team-1' },
        ],
      },
      fakeMeta as any,
    );

    expect(permission.granted_type).toBe(PermissionGrantedType.USER);
    expect(permission.subjects).toEqual([
      { type: SubjectType.USER, id: 'user-1' },
      {
        type: SubjectType.TEAM,
        id: 'team-1',
        hierarchy_scope: 'self_and_descendants',
      },
    ]);
  });

  it('replaces the existing grant and subjects atomically', async () => {
    const existing = fakeMeta.seedPermission({
      id: 'permission-1',
      entity: PermissionEntity.TABLE,
      entity_id: 'table-1',
      permission: PermissionKey.TABLE_VISIBILITY,
      granted_type: PermissionGrantedType.USER,
    });
    fakeMeta.seedSubject({
      fk_permission_id: existing.id,
      subject_type: SubjectType.USER,
      subject_id: 'old-user',
    });

    const permission = await Permission.set(
      context,
      {
        entity: PermissionEntity.TABLE,
        entity_id: 'table-1',
        permission: PermissionKey.TABLE_VISIBILITY,
        granted_type: PermissionGrantedType.ROLE,
        granted_role: PermissionRole.CREATOR,
        subjects: [],
      },
      fakeMeta as any,
    );

    expect(permission.id).toBe('permission-1');
    expect(permission.granted_type).toBe(PermissionGrantedType.ROLE);
    expect(permission.granted_role).toBe(PermissionRole.CREATOR);
    expect(permission.subjects).toEqual([]);
  });

  it('invalidates the cached list and in-request permissions', async () => {
    context.permissions = [grant()];
    await Permission.set(
      context,
      {
        entity: PermissionEntity.TABLE,
        entity_id: 'table-1',
        permission: PermissionKey.TABLE_RECORD_DELETE,
        granted_type: PermissionGrantedType.NOBODY,
      },
      fakeMeta as any,
    );
    expect(context.permissions).toBeUndefined();
    expect(NocoCache.deepDel).toHaveBeenCalledWith(
      context,
      'permission:base:list',
      'PARENT_TO_CHILD',
    );
  });

  it('rejects invalid grant shapes', async () => {
    await expect(
      Permission.set(
        context,
        {
          entity: PermissionEntity.TABLE,
          entity_id: 'table-1',
          permission: PermissionKey.TABLE_RECORD_ADD,
          granted_type: PermissionGrantedType.USER,
          subjects: [],
        },
        fakeMeta as any,
      ),
    ).rejects.toThrow('subjects are required for user grants');

    await expect(
      Permission.set(
        context,
        {
          entity: PermissionEntity.TABLE,
          entity_id: 'table-1',
          permission: PermissionKey.TABLE_RECORD_ADD,
          granted_type: PermissionGrantedType.ROLE,
          granted_role: PermissionRole.EDITOR,
          subjects: [{ type: SubjectType.USER, id: 'user-1' }],
        },
        fakeMeta as any,
      ),
    ).rejects.toThrow('subjects are only valid for user grants');

    await expect(
      Permission.set(
        context,
        {
          entity: PermissionEntity.TABLE,
          entity_id: 'table-1',
          permission: PermissionKey.RECORD_FIELD_EDIT,
          granted_type: PermissionGrantedType.NOBODY,
        },
        fakeMeta as any,
      ),
    ).rejects.toThrow('is not a table permission');

    await expect(
      Permission.set(
        context,
        {
          entity: PermissionEntity.FIELD,
          entity_id: 'field-1',
          permission: PermissionKey.TABLE_RECORD_ADD,
          granted_type: PermissionGrantedType.NOBODY,
        },
        fakeMeta as any,
      ),
    ).rejects.toThrow('is not a field permission');
  });
});

describe('Permission.delete', () => {
  it('deletes the grant and its subjects', async () => {
    const existing = fakeMeta.seedPermission({
      id: 'permission-1',
      entity: PermissionEntity.TABLE,
      entity_id: 'table-1',
      permission: PermissionKey.TABLE_DATA_DOWNLOAD,
      granted_type: PermissionGrantedType.ROLE,
      granted_role: PermissionRole.EDITOR,
    });
    fakeMeta.seedSubject({
      fk_permission_id: existing.id,
      subject_type: SubjectType.USER,
      subject_id: 'user-1',
    });

    await expect(
      Permission.delete(context, 'permission-1', fakeMeta as any),
    ).resolves.toBe(true);
    await expect(
      Permission.list(context, 'base', fakeMeta as any),
    ).resolves.toEqual([]);
  });

  it('returns false for an unknown grant', async () => {
    await expect(
      Permission.delete(context, 'missing', fakeMeta as any),
    ).resolves.toBe(false);
  });
});

describe('Permission.isAllowed', () => {
  it('allows when no grant exists', async () => {
    await expect(
      Permission.isAllowed(context, null, user, fakeMeta as any),
    ).resolves.toBe(true);
  });

  it('denies a caller without an id', async () => {
    await expect(
      Permission.isAllowed(
        context,
        grant(),
        { ...user, id: undefined },
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
  });

  it('denies nobody grants', async () => {
    await expect(
      Permission.isAllowed(
        context,
        grant({ granted_type: PermissionGrantedType.NOBODY }),
        user,
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
  });

  it('applies role power for role grants', async () => {
    const creatorGrant = grant({ granted_role: PermissionRole.CREATOR });

    await expect(
      Permission.isAllowed(
        context,
        creatorGrant,
        { id: 'creator', role: ProjectRoles.CREATOR },
        fakeMeta as any,
      ),
    ).resolves.toBe(true);
    await expect(
      Permission.isAllowed(
        context,
        creatorGrant,
        { id: 'editor', role: ProjectRoles.EDITOR },
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
    await expect(
      Permission.isAllowed(
        context,
        grant({ granted_role: PermissionRole.EDITOR }),
        { id: 'viewer', role: ProjectRoles.VIEWER },
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
  });

  it('matches named users only', async () => {
    const userGrant = grant({
      granted_type: PermissionGrantedType.USER,
      granted_role: null,
      subjects: [{ type: SubjectType.USER, id: 'user-1' }],
    });

    await expect(
      Permission.isAllowed(context, userGrant, user, fakeMeta as any),
    ).resolves.toBe(true);
    await expect(
      Permission.isAllowed(
        context,
        userGrant,
        { ...user, id: 'user-2' },
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
  });

  it('matches team subjects on self and descendants', async () => {
    const teamGrant = grant({
      granted_type: PermissionGrantedType.USER,
      granted_role: null,
      subjects: [{ type: SubjectType.TEAM, id: 'engineering' }],
    });
    const teams = [{ team_id: 'frontend', path: '/engineering/frontend' }];

    await expect(
      Permission.isAllowed(
        context,
        teamGrant,
        { ...user, teams },
        fakeMeta as any,
      ),
    ).resolves.toBe(true);
    await expect(
      Permission.isAllowed(
        context,
        teamGrant,
        {
          ...user,
          teams: [{ team_id: 'frontend', path: '/product/frontend' }],
        },
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
  });

  it('honours self_only for team subjects', async () => {
    const teamGrant = grant({
      granted_type: PermissionGrantedType.USER,
      granted_role: null,
      subjects: [
        {
          type: SubjectType.TEAM,
          id: 'frontend',
          hierarchy_scope: 'self_only',
        },
      ],
    });

    await expect(
      Permission.isAllowed(
        context,
        teamGrant,
        { ...user, teams: [{ team_id: 'frontend', path: '/frontend' }] },
        fakeMeta as any,
      ),
    ).resolves.toBe(true);
    await expect(
      Permission.isAllowed(
        context,
        teamGrant,
        {
          ...user,
          teams: [{ team_id: 'child', path: '/frontend/child' }],
        },
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
  });

  it('matches agent subjects only for agents', async () => {
    const agentGrant = grant({
      granted_type: PermissionGrantedType.USER,
      granted_role: null,
      subjects: [{ type: SubjectType.AGENT, id: 'agent-1' }],
    });

    await expect(
      Permission.isAllowed(
        context,
        agentGrant,
        { id: 'agent-1', role: ProjectRoles.EDITOR, is_agent: true },
        fakeMeta as any,
      ),
    ).resolves.toBe(true);
    await expect(
      Permission.isAllowed(
        context,
        agentGrant,
        { id: 'agent-1', role: ProjectRoles.EDITOR },
        fakeMeta as any,
      ),
    ).resolves.toBe(false);
  });
});
