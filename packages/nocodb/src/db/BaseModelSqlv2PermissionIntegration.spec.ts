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
import { BaseModelDelete } from '~/db/BaseModelSqlv2/delete';
import { BaseModelSqlv2 } from '~/db/BaseModelSqlv2';

// Runs the real BaseModelSqlv2 write hooks (the enforcement point for record
// add and delete) without a database: the instance is built without its
// constructor, and only the grants and the delete executor are replaced.

// ESM-only or app-bootstrapping modules BaseModelSqlv2 imports but these hooks never use.
jest.mock('nanoid', () => ({
  nanoid: () => 'id',
  customAlphabet: () => () => 'id',
}));
jest.mock('request-filtering-agent', () => ({
  globalHttpAgent: {},
  globalHttpsAgent: {},
  RequestFilteringHttpAgent: class {},
  RequestFilteringHttpsAgent: class {},
}));
jest.mock('decode-uri-component', () => ({
  __esModule: true,
  default: (value: string) => value,
}));
jest.mock('~/Noco', () => ({ __esModule: true, default: {} }));
jest.mock('~/models', () => ({
  Permission: jest.requireActual('~/models/Permission').default,
}));
jest.mock('~/db/BaseModelSqlv2/delete', () => ({
  BaseModelDelete: jest.fn(),
}));

const TABLE_ID = 'table-1';

const context = { workspace_id: 'workspace', base_id: 'base' } as NcContext;

const reqFor = (role: ProjectRoles, id = `${role}-id`) =>
  ({ user: { id, base_roles: { [role]: true } } } as any);

const grant = (key: PermissionKey, overrides: Partial<Permission> = {}) =>
  new Permission({
    entity: PermissionEntity.TABLE,
    entity_id: TABLE_ID,
    permission: key,
    granted_type: PermissionGrantedType.ROLE,
    granted_role: PermissionRole.CREATOR,
    enforce_for_form: true,
    enforce_for_automation: true,
    subjects: [],
    ...overrides,
  });

const ADD = PermissionKey.TABLE_RECORD_ADD;
const DELETE = PermissionKey.TABLE_RECORD_DELETE;

const ADD_DENIED = /permission to create records/;
const DELETE_DENIED = /permission to delete records/;

let handleHooks: jest.Mock;
let delegate: { bulkAll: jest.Mock; permanentDeleteByIds: jest.Mock };

const newModel = (): any => {
  const instance: any = Object.create(BaseModelSqlv2.prototype);
  instance.context = context;
  instance.model = { id: TABLE_ID, title: 'Table', synced: false };
  instance.handleHooks = handleHooks;
  return instance;
};

const withGrants = (...grants: Permission[]) =>
  jest.spyOn(Permission, 'list').mockResolvedValue(grants);

beforeEach(() => {
  handleHooks = jest.fn();
  delegate = {
    bulkAll: jest.fn().mockResolvedValue('bulk-all'),
    permanentDeleteByIds: jest.fn().mockResolvedValue('deleted'),
  };
  (BaseModelDelete as unknown as jest.Mock).mockImplementation(() => delegate);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('BaseModelSqlv2 record add', () => {
  const run = {
    beforeInsert: (req: any) => newModel().beforeInsert({}, req),
    beforeBulkInsert: (req: any) => newModel().beforeBulkInsert([{}], req),
  };

  describe.each(Object.keys(run) as (keyof typeof run)[])('%s', (hook) => {
    it('rejects an editor when only creators and up may add', async () => {
      withGrants(grant(ADD));

      await expect(run[hook](reqFor(ProjectRoles.EDITOR))).rejects.toThrow(
        ADD_DENIED,
      );
      expect(handleHooks).not.toHaveBeenCalled();
    });

    it('lets a creator through and carries on to the hooks', async () => {
      withGrants(grant(ADD));

      await run[hook](reqFor(ProjectRoles.CREATOR));

      expect(handleHooks).toHaveBeenCalledTimes(1);
    });

    it('rejects everyone, owners included, when the grant is Nobody', async () => {
      withGrants(grant(ADD, { granted_type: PermissionGrantedType.NOBODY }));

      await expect(run[hook](reqFor(ProjectRoles.CREATOR))).rejects.toThrow(
        ADD_DENIED,
      );
      await expect(run[hook](reqFor(ProjectRoles.OWNER))).rejects.toThrow(
        ADD_DENIED,
      );
    });

    it('only lets the named users through a specific-users grant', async () => {
      withGrants(
        grant(ADD, {
          granted_type: PermissionGrantedType.USER,
          granted_role: undefined,
          subjects: [{ type: SubjectType.USER, id: 'editor-a' }] as any,
        }),
      );

      await expect(
        run[hook](reqFor(ProjectRoles.EDITOR, 'editor-b')),
      ).rejects.toThrow(ADD_DENIED);
      await expect(
        run[hook](reqFor(ProjectRoles.EDITOR, 'editor-a')),
      ).resolves.toBeUndefined();
    });

    it('does not change the default when there is no grant', async () => {
      withGrants();

      await expect(
        run[hook](reqFor(ProjectRoles.EDITOR)),
      ).resolves.toBeUndefined();
    });

    it('is not affected by the delete grant or a grant on another table', async () => {
      withGrants(
        grant(DELETE, { granted_type: PermissionGrantedType.NOBODY }),
        grant(ADD, {
          entity_id: 'other-table',
          granted_type: PermissionGrantedType.NOBODY,
        }),
      );

      await expect(
        run[hook](reqFor(ProjectRoles.EDITOR)),
      ).resolves.toBeUndefined();
    });

    it('treats a call with no acting user as internal', async () => {
      const list = withGrants(
        grant(ADD, { granted_type: PermissionGrantedType.NOBODY }),
      );

      await expect(run[hook](undefined)).resolves.toBeUndefined();
      expect(list).not.toHaveBeenCalled();
    });
  });

  it('beforeBulkInsert skips the check for trusted internal copies', async () => {
    withGrants(grant(ADD, { granted_type: PermissionGrantedType.NOBODY }));

    await expect(
      newModel().beforeBulkInsert([{}], reqFor(ProjectRoles.EDITOR), {
        skipPermissionCheck: true,
      }),
    ).resolves.toBeUndefined();
  });

  it('beforeInsert has no skip: an editor cannot bypass a Nobody grant', async () => {
    withGrants(grant(ADD, { granted_type: PermissionGrantedType.NOBODY }));

    await expect(
      newModel().beforeInsert({}, reqFor(ProjectRoles.EDITOR), {
        allowSystemColumn: true,
      }),
    ).rejects.toThrow(ADD_DENIED);
  });
});

describe('BaseModelSqlv2 record delete', () => {
  const run = {
    beforeDelete: (req: any) => newModel().beforeDelete({}, req),
    beforeBulkDelete: (req: any) => newModel().beforeBulkDelete([{}], req),
    bulkDeleteAll: (req: any) => newModel().bulkDeleteAll({}, { cookie: req }),
    permanentDeleteByIds: (req: any) =>
      newModel().permanentDeleteByIds(['1'], req),
  };

  describe.each(Object.keys(run) as (keyof typeof run)[])('%s', (hook) => {
    it('rejects an editor when only creators and up may delete', async () => {
      withGrants(grant(DELETE));

      await expect(run[hook](reqFor(ProjectRoles.EDITOR))).rejects.toThrow(
        DELETE_DENIED,
      );
      expect(handleHooks).not.toHaveBeenCalled();
      expect(delegate.bulkAll).not.toHaveBeenCalled();
      expect(delegate.permanentDeleteByIds).not.toHaveBeenCalled();
    });

    it('lets a creator through', async () => {
      withGrants(grant(DELETE));

      await expect(
        run[hook](reqFor(ProjectRoles.CREATOR)),
      ).resolves.not.toThrow();
    });

    it('rejects everyone, owners included, when the grant is Nobody', async () => {
      withGrants(grant(DELETE, { granted_type: PermissionGrantedType.NOBODY }));

      await expect(run[hook](reqFor(ProjectRoles.CREATOR))).rejects.toThrow(
        DELETE_DENIED,
      );
      await expect(run[hook](reqFor(ProjectRoles.OWNER))).rejects.toThrow(
        DELETE_DENIED,
      );
    });

    it('does not change the default when there is no grant', async () => {
      withGrants();

      await expect(
        run[hook](reqFor(ProjectRoles.EDITOR)),
      ).resolves.not.toThrow();
    });

    it('is not affected by the add grant', async () => {
      withGrants(grant(ADD, { granted_type: PermissionGrantedType.NOBODY }));

      await expect(
        run[hook](reqFor(ProjectRoles.EDITOR)),
      ).resolves.not.toThrow();
    });
  });

  it('bulkDeleteAll deletes through the executor once allowed', async () => {
    withGrants(grant(DELETE));

    await expect(
      newModel().bulkDeleteAll({}, { cookie: reqFor(ProjectRoles.CREATOR) }),
    ).resolves.toBe('bulk-all');
    expect(delegate.bulkAll).toHaveBeenCalledTimes(1);
  });

  it('bulkDeleteAll skips the check for trusted system sweeps', async () => {
    withGrants(grant(DELETE, { granted_type: PermissionGrantedType.NOBODY }));

    await expect(
      newModel().bulkDeleteAll(
        {},
        { cookie: reqFor(ProjectRoles.EDITOR), skipPermissionCheck: true },
      ),
    ).resolves.toBe('bulk-all');
  });

  it('permanentDeleteByIds skips the check when told to', async () => {
    withGrants(grant(DELETE, { granted_type: PermissionGrantedType.NOBODY }));

    await expect(
      newModel().permanentDeleteByIds(
        ['1'],
        reqFor(ProjectRoles.EDITOR),
        false,
        {
          skipPermissionCheck: true,
        },
      ),
    ).resolves.toBe('deleted');
  });
});

describe('BaseModelSqlv2.checkPermission', () => {
  it('leaves field permissions and other keys alone', async () => {
    const list = withGrants(
      grant(PermissionKey.RECORD_FIELD_EDIT, {
        entity: PermissionEntity.FIELD,
        granted_type: PermissionGrantedType.NOBODY,
      }),
    );
    const model = newModel();

    await model.checkPermission({
      entity: PermissionEntity.FIELD,
      entityId: 'field-1',
      permission: PermissionKey.RECORD_FIELD_EDIT,
      user: reqFor(ProjectRoles.EDITOR).user,
      req: reqFor(ProjectRoles.EDITOR),
    });
    await model.checkPermission({
      entity: PermissionEntity.TABLE,
      entityId: TABLE_ID,
      permission: PermissionKey.TABLE_DATA_DOWNLOAD,
      user: reqFor(ProjectRoles.EDITOR).user,
      req: reqFor(ProjectRoles.EDITOR),
    });

    expect(list).not.toHaveBeenCalled();
  });

  it('checks every table id it is given', async () => {
    withGrants(
      grant(ADD, {
        entity_id: 'table-2',
        granted_type: PermissionGrantedType.NOBODY,
      }),
    );

    await expect(
      newModel().checkPermission({
        entity: PermissionEntity.TABLE,
        entityId: [TABLE_ID, 'table-2'],
        permission: ADD,
        user: reqFor(ProjectRoles.EDITOR).user,
        req: reqFor(ProjectRoles.EDITOR),
      }),
    ).rejects.toThrow(ADD_DENIED);
  });
});
