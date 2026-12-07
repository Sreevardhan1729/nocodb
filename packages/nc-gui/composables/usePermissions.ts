import type { PermissionGrantedType, PermissionRole } from 'nocodb-sdk'
import {
  EVERYONE_DEFAULT_PERMISSION_KEYS,
  PermissionEntity,
  PermissionKey,
  PermissionOptionValue,
  PermissionOptions,
  PermissionRoleMap,
  ProjectRoles,
  getPermissionIcon,
  getPermissionLabel,
  getPermissionOption,
  getPermissionOptionValue,
  getStandingRole,
} from 'nocodb-sdk'

// Re-export the interface from SDK for backward compatibility
export type { PermissionOption } from 'nocodb-sdk'

export interface IsAllowedOptions {
  /** The check is for a form submission; an anonymous submitter can never match a grant. */
  isFormView?: boolean
  /** Kept for callers written against the EE signature; plan gating does not exist here. */
  ignorePlanBlock?: boolean
}

/**
 * Table permissions for the current base, read from the grants the base
 * payload carries (`base.permissions`), so every member can evaluate them
 * without the creator-only permissions API.
 *
 * Presentation only: the server stays authoritative. Field permissions are not
 * enforced yet, so field checks always pass.
 */
export const usePermissions = () => {
  // Use centralized permission options from SDK
  const permissionOptions = PermissionOptions

  const { base } = storeToRefs(useBase())

  const { user } = useGlobal()

  const { baseRoles } = useRoles()

  const basesStore = useBases()

  // Permissions data grouped by entity
  const permissionsByEntity = computed<Record<string, any[]>>(() => {
    const grouped: Record<string, any[]> = {}

    for (const permission of base.value?.permissions ?? []) {
      ;(grouped[permission.entity] ??= []).push(permission)
    }

    return grouped
  })

  const permissionKey = (entity: string, entityId: string, permission: string) => `${entity}:${entityId}:${permission}`

  // Looked up on every cell/column render, so index the grants once.
  const permissionsByKey = computed(() => {
    const byKey = new Map<string, any>()

    for (const permission of base.value?.permissions ?? []) {
      byKey.set(permissionKey(permission.entity, permission.entity_id, permission.permission), permission)
    }

    return byKey
  })

  // Get permission summary for an entity (returns internal value)
  const getPermissionSummary = (entity: string, entityId: string, permissionType: string) => {
    const permission = permissionsByKey.value.get(permissionKey(entity, entityId, permissionType))

    if (!permission) {
      // No grant: the default is Everyone for these keys, Editors & up for the rest.
      return (EVERYONE_DEFAULT_PERMISSION_KEYS as string[]).includes(permissionType)
        ? PermissionOptionValue.EVERYONE
        : PermissionOptionValue.EDITORS_AND_UP
    }

    return getPermissionOptionValue(permission.granted_type as PermissionGrantedType, permission.granted_role as PermissionRole)
  }

  // Get permission summary with display label
  const getPermissionSummaryLabel = (entity: string, entityId: string, permissionType: string) => {
    const internalValue = getPermissionSummary(entity, entityId, permissionType)
    return getPermissionLabel(internalValue)
  }

  const isAllowed = (entity: string, entityId: string, permissionType: string, opts?: IsAllowedOptions) => {
    // Field permissions are not enforced yet.
    if (entity !== PermissionEntity.TABLE) return true

    const permission = permissionsByKey.value.get(permissionKey(entity, entityId, permissionType))

    // No grant: the route ACL already decides who can do this.
    if (!permission) return true

    const role = getStandingRole({ base_roles: baseRoles.value ?? {} })

    // As on the server, owners always see their tables; the data actions
    // (add, delete, download) bind them like anyone else.
    if (role === ProjectRoles.OWNER && permissionType === PermissionKey.TABLE_VISIBILITY) return true

    // A public form's submitter is anonymous: no grant matches, unless the
    // grant is not enforced for forms.
    if (opts?.isFormView && !user.value?.id) return permission.enforce_for_form === false

    return evaluateTableFieldPermission(permission, {
      userId: user.value?.id,
      permissionRole: role ? PermissionRoleMap[role as keyof typeof PermissionRoleMap] : undefined,
      // Team membership is not available in the browser, so a team subject
      // never matches here and the server decides.
      directTeams: [],
    })
  }

  // Grants only reach the browser with the base payload, so reload the base
  // after a change.
  const refreshPermissions = async () => {
    if (!base.value?.id) return

    await basesStore.loadProject(base.value.id, true)
  }

  const getPermissionColor = (..._args: any[]): string => {
    return 'gray'
  }

  const getPermissionTextColor = (..._args: any[]): string => {
    return 'text-gray-700'
  }

  return {
    permissionOptions,
    permissionsByEntity,
    getPermissionOption,
    getPermissionLabel,
    getPermissionIcon,
    getPermissionColor,
    getPermissionTextColor,
    getPermissionSummary,
    getPermissionSummaryLabel,
    isAllowed,
    refreshPermissions,
  }
}
