<script setup lang="ts">
import {
  PermissionEntity,
  PermissionKey,
  PermissionMeta,
  PermissionOptionValue,
  ProjectRoles,
  SubjectType,
  extractRolesObj,
  getPermissionOption,
} from 'nocodb-sdk'
import type { PermissionSetV3Type } from 'nocodb-sdk'

interface Props {
  tableId: string
  permissionsFieldWrapperClass?: string
  permissionsTableWrapperClass?: string
  hideSectionTitle?: boolean
}

const props = defineProps<Props>()

const { t } = useI18n()

const { base } = storeToRefs(useBase())

const basesStore = useBases()

const { baseRoles } = useRoles()

const { getPermissionSummary, refreshPermissions } = usePermissions()

const { setPermission, deletePermission } = useTablePermissionsApi()

const TABLE_KEYS = [
  PermissionKey.TABLE_VISIBILITY,
  PermissionKey.TABLE_RECORD_ADD,
  PermissionKey.TABLE_RECORD_DELETE,
  PermissionKey.TABLE_DATA_DOWNLOAD,
] as const

type TableKey = (typeof TABLE_KEYS)[number]

// "Everyone" and the add/delete default ("Editors & up") are what you get with
// no grant, so picking them deletes the grant instead of storing one.
const DEFAULT_OPTION: Record<TableKey, PermissionOptionValue> = {
  [PermissionKey.TABLE_VISIBILITY]: PermissionOptionValue.EVERYONE,
  [PermissionKey.TABLE_RECORD_ADD]: PermissionOptionValue.EDITORS_AND_UP,
  [PermissionKey.TABLE_RECORD_DELETE]: PermissionOptionValue.EDITORS_AND_UP,
  [PermissionKey.TABLE_DATA_DOWNLOAD]: PermissionOptionValue.EVERYONE,
}

const OPTIONS: Record<TableKey, PermissionOptionValue[]> = {
  [PermissionKey.TABLE_VISIBILITY]: [
    PermissionOptionValue.EVERYONE,
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
  ],
  [PermissionKey.TABLE_RECORD_ADD]: [
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
    PermissionOptionValue.NOBODY,
  ],
  [PermissionKey.TABLE_RECORD_DELETE]: [
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
    PermissionOptionValue.NOBODY,
  ],
  [PermissionKey.TABLE_DATA_DOWNLOAD]: [
    PermissionOptionValue.EVERYONE,
    PermissionOptionValue.EDITORS_AND_UP,
    PermissionOptionValue.CREATORS_AND_UP,
    PermissionOptionValue.SPECIFIC_USERS,
  ],
}

const isOwner = computed(() => !!baseRoles.value?.[ProjectRoles.OWNER])

// Creators open this editor, but table visibility is owner-only.
const isReadOnlyKey = (key: TableKey) => key === PermissionKey.TABLE_VISIBILITY && !isOwner.value

const grantFor = (key: TableKey) =>
  base.value?.permissions?.find(
    (p) => p.entity === PermissionEntity.TABLE && p.entity_id === props.tableId && p.permission === key,
  )

const grantUserIds = (key: TableKey) =>
  (grantFor(key)?.subjects ?? []).filter((s) => s.type === SubjectType.USER).map((s) => s.id)

// What the member just picked, until the server confirms it. "Specific users"
// has to be shown before any member is chosen, since a user grant needs one.
const pendingOption = ref<Partial<Record<TableKey, PermissionOptionValue>>>({})

const pendingUserIds = ref<Partial<Record<TableKey, string[]>>>({})

const savingKeys = ref<Partial<Record<TableKey, boolean>>>({})

const errors = ref<Partial<Record<TableKey, string>>>({})

const optionValue = (key: TableKey) =>
  pendingOption.value[key] ?? getPermissionSummary(PermissionEntity.TABLE, props.tableId, key)

const selectedUserIds = (key: TableKey) => pendingUserIds.value[key] ?? grantUserIds(key)

const optionsFor = (key: TableKey) =>
  OPTIONS[key].map((value) => ({
    value,
    label: getPermissionOption(value)?.label ?? value,
    description: getPermissionOption(value)?.description,
  }))

const clearPending = (key: TableKey) => {
  delete pendingOption.value[key]
  delete pendingUserIds.value[key]
}

const run = async (key: TableKey, action: () => Promise<void>) => {
  errors.value[key] = ''
  savingKeys.value[key] = true

  try {
    await action()
    await refreshPermissions()
    clearPending(key)
  } catch (e: any) {
    // Show what is actually stored, not the pick that failed.
    clearPending(key)
    errors.value[key] = await extractSdkResponseErrorMsg(e)
  } finally {
    savingKeys.value[key] = false
  }
}

const removeGrant = async (key: TableKey) => {
  const grant = grantFor(key)

  if (grant?.id) await deletePermission(base.value.id!, grant.id)
}

const saveGrant = async (key: TableKey, grant: Pick<PermissionSetV3Type, 'granted_type' | 'granted_role' | 'subjects'>) => {
  await setPermission(base.value.id!, {
    entity: 'table',
    entity_id: props.tableId,
    permission: key,
    ...grant,
  })
}

const onOptionChange = async (key: TableKey, value: PermissionOptionValue) => {
  if (value === PermissionOptionValue.SPECIFIC_USERS) {
    // Nothing to save until members are picked.
    if (grantFor(key)?.granted_type !== 'user') {
      errors.value[key] = ''
      pendingOption.value[key] = value
      pendingUserIds.value[key] = []
    }
    return
  }

  pendingOption.value[key] = value

  await run(key, async () => {
    if (value === DEFAULT_OPTION[key]) return removeGrant(key)

    if (value === PermissionOptionValue.NOBODY) return saveGrant(key, { granted_type: 'nobody' })

    return saveGrant(key, {
      granted_type: 'role',
      granted_role: value === PermissionOptionValue.CREATORS_AND_UP ? 'creator' : 'editor',
    })
  })
}

const onUsersChange = async (key: TableKey, userIds: string[]) => {
  pendingOption.value[key] = PermissionOptionValue.SPECIFIC_USERS
  pendingUserIds.value[key] = userIds

  // A user grant needs at least one member.
  if (!userIds.length) {
    errors.value[key] = t('objects.permissions.selectMembersToApply')
    return
  }

  await run(key, () =>
    saveGrant(key, {
      granted_type: 'user',
      subjects: userIds.map((id) => ({ type: 'user', id })),
    }),
  )
}

// Only editors and above can be given these permissions.
const members = ref<any[]>([])

const loadMembers = async () => {
  if (!base.value?.id) return

  const { users } = await basesStore.getBaseUsers({ baseId: base.value.id })

  members.value = (users ?? [])
    .filter((user: any) => {
      const roles = extractRolesObj(user.roles)

      return roles?.[ProjectRoles.EDITOR] || roles?.[ProjectRoles.CREATOR] || roles?.[ProjectRoles.OWNER]
    })
    .map((user: any) => ({ ...user, fk_user_id: user.id }))
}

onMounted(loadMembers)

watch(() => base.value?.id, loadMembers)

// A grant that changed under us (reset, another tab) wins over a stale pick.
watch(
  () => props.tableId,
  () => {
    pendingOption.value = {}
    pendingUserIds.value = {}
    errors.value = {}
  },
)

const isResetting = ref(false)

const resetPermissions = () => {
  // The visibility grant is owner-only, so a creator's reset leaves it alone.
  const keys = TABLE_KEYS.filter((key) => grantFor(key) && !isReadOnlyKey(key))

  if (!keys.length) return

  Modal.confirm({
    title: t('objects.permissions.resetTablePermissions'),
    content: t('objects.permissions.resetTablePermissionsDescription'),
    okText: t('activity.resetPermissions'),
    cancelText: t('general.cancel'),
    onOk: async () => {
      isResetting.value = true

      try {
        for (const key of keys) await removeGrant(key)

        await refreshPermissions()
        pendingOption.value = {}
        pendingUserIds.value = {}
        errors.value = {}
        message.success(t('objects.permissions.permissionsReset'))
      } catch (e: any) {
        message.error(await extractSdkResponseErrorMsg(e))
      } finally {
        isResetting.value = false
      }
    },
  })
}

defineExpose({ resetPermissions })
</script>

<template>
  <div class="nc-permissions-modal-content flex flex-col gap-6 h-full overflow-auto nc-scrollbar-thin px-6 py-4">
    <div class="flex flex-col gap-4" :class="permissionsTableWrapperClass">
      <div v-if="!hideSectionTitle" class="text-base font-semibold text-nc-content-gray">
        {{ $t('objects.permissions.tablePermissions') }}
      </div>

      <div
        v-for="key of TABLE_KEYS"
        :key="key"
        class="nc-permission-row flex flex-col gap-2"
        :data-testid="`nc-permission-row-${key}`"
      >
        <div class="flex items-center justify-between gap-4">
          <div class="flex flex-col min-w-0">
            <div class="font-medium text-nc-content-gray">{{ PermissionMeta[key].label }}</div>
            <div v-if="isReadOnlyKey(key)" class="text-xs text-nc-content-gray-muted">
              {{ $t('objects.permissions.visibilityOwnerOnly') }}
            </div>
          </div>

          <div class="flex items-center gap-2 flex-none">
            <GeneralLoader v-if="savingKeys[key]" size="small" />
            <NcSelect
              :value="optionValue(key)"
              :options="optionsFor(key)"
              :disabled="isReadOnlyKey(key) || savingKeys[key] || isResetting"
              :data-testid="`nc-permission-select-${key}`"
              class="w-48"
              @update:value="onOptionChange(key, $event as PermissionOptionValue)"
            />
          </div>
        </div>

        <div v-if="optionValue(key) === PermissionOptionValue.SPECIFIC_USERS" class="flex flex-col gap-1">
          <div class="text-xs text-nc-content-gray-muted">{{ PermissionMeta[key].userSelectorDescription }}</div>
          <NcListUserSelector
            :value="selectedUserIds(key)"
            :users="members"
            :disabled="isReadOnlyKey(key) || savingKeys[key] || isResetting"
            show-roles
            :on-change="(ids: string[]) => onUsersChange(key, ids)"
          />
        </div>

        <div v-if="errors[key]" class="text-xs text-nc-content-red-medium" :data-testid="`nc-permission-error-${key}`">
          {{ errors[key] }}
        </div>
      </div>
    </div>

    <!-- Field permissions are not available yet; the section reserves the space. -->
    <div class="flex flex-col gap-2 opacity-60" :class="permissionsFieldWrapperClass">
      <div v-if="!hideSectionTitle" class="text-base font-semibold text-nc-content-gray">
        {{ $t('objects.permissions.fieldPermissions') }}
      </div>
      <div class="text-sm text-nc-content-gray-muted">{{ $t('objects.permissions.fieldPermissionsComingSoon') }}</div>
    </div>
  </div>
</template>
