import type { PermissionSetV3Type, PermissionV3Type } from 'nocodb-sdk'

/**
 * Thin wrapper over the v3 permissions endpoints. The generated SDK client has
 * no methods for them yet, so this goes through the raw instance; swap the
 * bodies here once it does.
 */
export const useTablePermissionsApi = () => {
  const { $api } = useNuxtApp()

  const path = (baseId: string) => `/api/v3/meta/bases/${baseId}/permissions`

  const setPermission = async (baseId: string, body: PermissionSetV3Type): Promise<PermissionV3Type> => {
    const { data } = await $api.instance.put(path(baseId), body)
    return data
  }

  const deletePermission = async (baseId: string, permissionId: string) => {
    await $api.instance.delete(`${path(baseId)}/${permissionId}`)
  }

  return { setPermission, deletePermission }
}
