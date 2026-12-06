import { PermissionEntity, PermissionKey, PermissionOptionValue, ProjectRoles, SubjectType } from 'nocodb-sdk'
import type { PermissionSetV3Type } from 'nocodb-sdk'

export const TABLE_PERMISSION_KEYS = [
  PermissionKey.TABLE_VISIBILITY,
  PermissionKey.TABLE_RECORD_ADD,
  PermissionKey.TABLE_RECORD_DELETE,
  PermissionKey.TABLE_DATA_DOWNLOAD,
] as const

export type TablePermissionKey = (typeof TABLE_PERMISSION_KEYS)[number]

// "Everyone" and the add/delete default ("Editors & up") are what you get with
// no grant, so picking them deletes the grant instead of storing one.
export const TABLE_PERMISSION_DEFAULT_OPTION: Record<TablePermissionKey, PermissionOptionValue> = {
  [PermissionKey.TABLE_VISIBILITY]: PermissionOptionValue.EVERYONE,
  [PermissionKey.TABLE_RECORD_ADD]: PermissionOptionValue.EDITORS_AND_UP,
  [PermissionKey.TABLE_RECORD_DELETE]: PermissionOptionValue.EDITORS_AND_UP,
  [PermissionKey.TABLE_DATA_DOWNLOAD]: PermissionOptionValue.EVERYONE,
}

export const TABLE_PERMISSION_OPTIONS: Record<TablePermissionKey, PermissionOptionValue[]> = {
  [PermissionKey.TABLE_VISIBILITY]: [
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
    PermissionOptionValue.EVERYONE,
  ],
  [PermissionKey.TABLE_RECORD_ADD]: [
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
    PermissionOptionValue.NOBODY,
  ],
  [PermissionKey.TABLE_RECORD_DELETE]: [
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
    PermissionOptionValue.NOBODY,
  ],
  [PermissionKey.TABLE_DATA_DOWNLOAD]: [
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
    PermissionOptionValue.EVERYONE,
  ],
}

/**
 * Edits table permissions for the editor dialog, the settings list and the
 * settings detail view. The picks that are still in flight are shared, so
 * choosing "Specific users" in a list cell is still there when the detail view
 * for that table opens.
 */
export const useTablePermissionEditor = () => {
  const { t } = useI18n()

  const { base } = storeToRefs(useBase())

  const { baseRoles } = useRoles()

  const { getPermissionSummary, refreshPermissions } = usePermissions()

  const { setPermission, deletePermission } = useTablePermissionsApi()

  const pendingOption = useState<Record<string, PermissionOptionValue>>('nc-table-permission-pending-option', () => ({}))

  const pendingUserIds = useState<Record<string, string[]>>('nc-table-permission-pending-users', () => ({}))

  const savingKeys = useState<Record<string, boolean>>('nc-table-permission-saving', () => ({}))

  const errors = useState<Record<string, string>>('nc-table-permission-errors', () => ({}))

  const slot = (tableId: string, key: TablePermissionKey) => `${tableId}:${key}`

  const isOwner = computed(() => !!baseRoles.value?.[ProjectRoles.OWNER])

  // Creators open this editor, but table visibility is owner-only.
  const isReadOnlyKey = (key: TablePermissionKey) => key === PermissionKey.TABLE_VISIBILITY && !isOwner.value

  const grantFor = (tableId: string, key: TablePermissionKey) =>
    base.value?.permissions?.find((p) => p.entity === PermissionEntity.TABLE && p.entity_id === tableId && p.permission === key)

  const grantUserIds = (tableId: string, key: TablePermissionKey) =>
    (grantFor(tableId, key)?.subjects ?? []).filter((s) => s.type === SubjectType.USER).map((s) => s.id)

  const optionValue = (tableId: string, key: TablePermissionKey) =>
    (pendingOption.value[slot(tableId, key)] ??
      getPermissionSummary(PermissionEntity.TABLE, tableId, key)) as PermissionOptionValue

  const selectedUserIds = (tableId: string, key: TablePermissionKey) =>
    pendingUserIds.value[slot(tableId, key)] ?? grantUserIds(tableId, key)

  const isSaving = (tableId: string, key: TablePermissionKey) => !!savingKeys.value[slot(tableId, key)]

  const errorFor = (tableId: string, key: TablePermissionKey) => errors.value[slot(tableId, key)]

  const clearPending = (tableId: string, key: TablePermissionKey) => {
    delete pendingOption.value[slot(tableId, key)]
    delete pendingUserIds.value[slot(tableId, key)]
  }

  const clearTable = (tableId: string) => {
    for (const key of TABLE_PERMISSION_KEYS) {
      clearPending(tableId, key)
      delete errors.value[slot(tableId, key)]
    }
  }

  const run = async (tableId: string, key: TablePermissionKey, action: () => Promise<void>) => {
    errors.value[slot(tableId, key)] = ''
    savingKeys.value[slot(tableId, key)] = true

    try {
      await action()
      await refreshPermissions()
      clearPending(tableId, key)
    } catch (e: any) {
      // Show what is actually stored, not the pick that failed.
      clearPending(tableId, key)
      errors.value[slot(tableId, key)] = await extractSdkResponseErrorMsg(e)
    } finally {
      savingKeys.value[slot(tableId, key)] = false
    }
  }

  const removeGrant = async (tableId: string, key: TablePermissionKey) => {
    const grant = grantFor(tableId, key)

    if (grant?.id) await deletePermission(base.value.id!, grant.id)
  }

  const saveGrant = async (
    tableId: string,
    key: TablePermissionKey,
    grant: Pick<PermissionSetV3Type, 'granted_type' | 'granted_role' | 'subjects'>,
  ) => {
    await setPermission(base.value.id!, { entity: 'table', entity_id: tableId, permission: key, ...grant })
  }

  /** Returns true when the pick still needs members before anything can be saved. */
  const onOptionChange = async (tableId: string, key: TablePermissionKey, value: PermissionOptionValue) => {
    const id = slot(tableId, key)

    if (value === PermissionOptionValue.SPECIFIC_USERS) {
      // Nothing to save until members are picked.
      if (grantFor(tableId, key)?.granted_type === 'user') return false

      errors.value[id] = ''
      pendingOption.value[id] = value
      pendingUserIds.value[id] = []

      return true
    }

    pendingOption.value[id] = value

    await run(tableId, key, async () => {
      if (value === TABLE_PERMISSION_DEFAULT_OPTION[key]) return removeGrant(tableId, key)

      if (value === PermissionOptionValue.NOBODY) return saveGrant(tableId, key, { granted_type: 'nobody' })

      return saveGrant(tableId, key, {
        granted_type: 'role',
        granted_role: value === PermissionOptionValue.CREATORS_AND_UP ? 'creator' : 'editor',
      })
    })

    return false
  }

  const onUsersChange = async (tableId: string, key: TablePermissionKey, userIds: string[]) => {
    const id = slot(tableId, key)

    pendingOption.value[id] = PermissionOptionValue.SPECIFIC_USERS
    pendingUserIds.value[id] = userIds

    // A user grant needs at least one member.
    if (!userIds.length) {
      errors.value[id] = t('objects.permissions.selectMembersToApply')
      return
    }

    await run(tableId, key, () =>
      saveGrant(tableId, key, { granted_type: 'user', subjects: userIds.map((userId) => ({ type: 'user', id: userId })) }),
    )
  }

  /** Clears every grant on the table the member is allowed to change. */
  const resetTable = async (tableId: string) => {
    // The visibility grant is owner-only, so a creator's reset leaves it alone.
    for (const key of TABLE_PERMISSION_KEYS) {
      if (grantFor(tableId, key) && !isReadOnlyKey(key)) await removeGrant(tableId, key)
    }

    await refreshPermissions()
    clearTable(tableId)
  }

  const hasResettableGrant = (tableId: string) =>
    TABLE_PERMISSION_KEYS.some((key) => grantFor(tableId, key) && !isReadOnlyKey(key))

  return {
    isReadOnlyKey,
    optionValue,
    selectedUserIds,
    isSaving,
    errorFor,
    clearTable,
    onOptionChange,
    onUsersChange,
    resetTable,
    hasResettableGrant,
  }
}
