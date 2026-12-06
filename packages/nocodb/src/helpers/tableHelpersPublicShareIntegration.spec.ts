import {
  PermissionEntity,
  PermissionGrantedType,
  PermissionKey,
  PermissionRole,
} from 'nocodb-sdk';
import type { NcContext } from '~/interface/config';
import { Permission } from '~/models';
import { isTableVisibleToPublicShare } from './tableHelpers';

jest.mock('~/Noco', () => ({ __esModule: true, default: {} }));

// Only the visibility rule is under test; skip the ESM-only helpers the rest of
// tableHelpers pulls in.
jest.mock('~/helpers/columnHelpers', () => ({}));
jest.mock('~/helpers/getUniqueName', () => ({}));
jest.mock('~/helpers/displayValueCycle', () => ({}));
jest.mock('~/helpers/accessSource', () => ({}));
jest.mock('~/utils/nc-config', () => ({ DriverClient: {} }));
jest.mock('~/utils', () => ({ isEE: false }));

jest.mock('~/models', () => ({
  Permission: { list: jest.fn() },
  Column: {},
  Model: {},
  ModelRoleVisibility: {},
  User: {},
  View: {},
}));

const context = { workspace_id: 'workspace', base_id: 'base' } as NcContext;

const visibilityGrant = (tableId: string) =>
  ({
    entity: PermissionEntity.TABLE,
    entity_id: tableId,
    permission: PermissionKey.TABLE_VISIBILITY,
    granted_type: PermissionGrantedType.ROLE,
    granted_role: PermissionRole.EDITOR,
  } as Permission);

describe('isTableVisibleToPublicShare', () => {
  it('allows a table with no visibility grant', async () => {
    (Permission.list as jest.Mock).mockResolvedValue([]);

    await expect(isTableVisibleToPublicShare(context, 'table-1')).resolves.toBe(
      true,
    );
    expect(Permission.list).toHaveBeenCalledWith(context, 'base');
  });

  it('refuses a table with any visibility grant', async () => {
    (Permission.list as jest.Mock).mockResolvedValue([
      visibilityGrant('table-1'),
    ]);

    await expect(isTableVisibleToPublicShare(context, 'table-1')).resolves.toBe(
      false,
    );
  });

  it('is not affected by grants on other tables or other permissions', async () => {
    (Permission.list as jest.Mock).mockResolvedValue([
      visibilityGrant('table-2'),
      {
        ...visibilityGrant('table-1'),
        permission: PermissionKey.TABLE_RECORD_ADD,
      } as Permission,
    ]);

    await expect(isTableVisibleToPublicShare(context, 'table-1')).resolves.toBe(
      true,
    );
  });
});
