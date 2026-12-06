import {
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  PermissionRole,
  SubjectType,
} from 'nocodb-sdk';
import type { NcContext } from '~/interface/config';
import { BaseUser, Permission } from '~/models';
import Noco from '~/Noco';
import { importTablePermissions } from './importTablePermissions';

jest.mock('~/Noco', () => ({ __esModule: true, default: { ncMeta: {} } }));

jest.mock('~/models', () => ({
  BaseUser: { getUsersList: jest.fn() },
  Permission: { set: jest.fn() },
}));

const context = { workspace_id: 'workspace', base_id: 'new-base' } as NcContext;

const idMap = new Map([
  ['old-table', 'new-table'],
  ['old-field', 'new-field'],
]);

const getIdOrExternalId = (id: string) => idMap.get(id);

const grant = (overrides: Record<string, any> = {}) => ({
  entity: PermissionEntity.TABLE,
  entity_id: 'old-table',
  permission: PermissionKey.TABLE_RECORD_ADD,
  granted_type: PermissionGrantedType.ROLE,
  granted_role: PermissionRole.CREATOR,
  enforce_for_form: false,
  enforce_for_automation: true,
  ...overrides,
});

const logger = { warn: jest.fn() } as any;

const run = (permissions: any[]) =>
  importTablePermissions(context, {
    permissions,
    getIdOrExternalId,
    createdBy: 'importer',
    logger,
  });

const setCalls = () =>
  (Permission.set as jest.Mock).mock.calls.map((c) => c[1]);

const teamExists = (exists: boolean) => {
  const query: any = {
    where: jest.fn(() => query),
    first: jest.fn(async () => (exists ? { id: 'team-1' } : undefined)),
  };
  (Noco.ncMeta as any).knexConnection = jest.fn(() => query);
};

beforeEach(() => {
  jest.clearAllMocks();
  (BaseUser.getUsersList as jest.Mock).mockResolvedValue([
    { id: 'user-1', email: 'ana@example.com' },
    { id: 'user-2', email: 'bo@example.com' },
  ]);
  teamExists(true);
});

describe('importTablePermissions', () => {
  it('remaps the entity and keeps the grant as exported', async () => {
    await run([grant()]);

    expect(Permission.set).toHaveBeenCalledWith(context, {
      entity: 'table',
      entity_id: 'new-table',
      permission: PermissionKey.TABLE_RECORD_ADD,
      granted_type: 'role',
      granted_role: 'creator',
      subjects: undefined,
      enforce_for_form: false,
      enforce_for_automation: true,
      created_by: 'importer',
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('remaps field grants and skips entities that did not come across', async () => {
    await run([
      grant({
        entity: PermissionEntity.FIELD,
        entity_id: 'old-field',
        permission: PermissionKey.RECORD_FIELD_EDIT,
      }),
      grant({ entity_id: 'dropped-table' }),
    ]);

    expect(setCalls()).toHaveLength(1);
    expect(setCalls()[0].entity_id).toBe('new-field');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('1 grant(s) skipped'),
    );
  });

  it('keeps a nobody grant with no role', async () => {
    await run([
      grant({ granted_type: PermissionGrantedType.NOBODY, granted_role: null }),
    ]);

    expect(setCalls()[0]).toMatchObject({
      granted_type: 'nobody',
      granted_role: null,
    });
  });

  it('matches user subjects by id, then by email', async () => {
    await run([
      grant({
        granted_type: PermissionGrantedType.USER,
        granted_role: null,
        subjects: [
          { type: 'user', id: 'user-1' },
          { type: 'user', id: 'unknown-id', email: 'BO@example.com' },
        ],
      }),
    ]);

    expect(setCalls()[0].granted_type).toBe('user');
    expect(setCalls()[0].subjects).toEqual([
      { type: SubjectType.USER, id: 'user-1' },
      { type: SubjectType.USER, id: 'user-2' },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('drops unresolvable subjects but keeps the ones that match', async () => {
    await run([
      grant({
        granted_type: PermissionGrantedType.USER,
        granted_role: null,
        subjects: [
          { type: 'user', id: 'user-1' },
          { type: 'user', id: 'stranger' },
        ],
      }),
    ]);

    expect(setCalls()[0].subjects).toEqual([
      { type: SubjectType.USER, id: 'user-1' },
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('1 subject(s) could not be matched'),
    );
  });

  it('fails closed when no subject of a user grant resolves', async () => {
    await run([
      grant({
        granted_type: PermissionGrantedType.USER,
        granted_role: null,
        subjects: [{ type: 'user', id: 'stranger' }],
      }),
    ]);

    expect(setCalls()[0]).toMatchObject({
      granted_type: 'nobody',
      granted_role: null,
      subjects: undefined,
    });
  });

  it('keeps team subjects only while the team exists', async () => {
    const teamGrant = grant({
      granted_type: PermissionGrantedType.USER,
      granted_role: null,
      subjects: [{ type: 'team', id: 'team-1', hierarchy_scope: 'self_only' }],
    });

    await run([teamGrant]);
    expect(setCalls()[0].subjects).toEqual([
      { type: SubjectType.TEAM, id: 'team-1', hierarchy_scope: 'self_only' },
    ]);

    jest.clearAllMocks();
    teamExists(false);
    await run([teamGrant]);
    expect(setCalls()[0].granted_type).toBe('nobody');
  });

  it('skips a grant the model rejects and carries on', async () => {
    (Permission.set as jest.Mock)
      .mockRejectedValueOnce(new Error('invalid grant'))
      .mockResolvedValue(undefined);

    await run([grant(), grant({ entity_id: 'old-table' })]);

    expect(Permission.set).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('invalid grant'),
    );
  });

  it('does nothing without grants', async () => {
    await run([]);

    expect(Permission.set).not.toHaveBeenCalled();
    expect(BaseUser.getUsersList).not.toHaveBeenCalled();
  });
});
