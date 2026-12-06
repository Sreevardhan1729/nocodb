<script setup lang="ts">
import { PermissionKey, PermissionMeta, PermissionOptionValue, ProjectRoles, extractRolesObj } from 'nocodb-sdk'
import type { TablePermissionKey } from '~/composables/useTablePermissionEditor'

interface Props {
  tableId: string
  /** `inline`: label left, dropdown right. `stacked`: dropdown under its label. */
  layout?: 'inline' | 'stacked'
}

const props = withDefaults(defineProps<Props>(), { layout: 'inline' })

const { t } = useI18n()

const { base } = storeToRefs(useBase())

const basesStore = useBases()

const {
  isReadOnlyKey,
  optionValue,
  selectedUserIds,
  isSaving,
  errorFor,
  onOptionChange,
  onUsersChange,
  resetTable,
  hasResettableGrant,
} = useTablePermissionEditor()

const sections = computed<{ title: string; keys: TablePermissionKey[] }[]>(() => [
  { title: t('title.tableVisibility'), keys: [PermissionKey.TABLE_VISIBILITY] },
  { title: t('title.recordOperations'), keys: [PermissionKey.TABLE_RECORD_ADD, PermissionKey.TABLE_RECORD_DELETE] },
  { title: t('labels.downloadData'), keys: [PermissionKey.TABLE_DATA_DOWNLOAD] },
])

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

const isResetting = ref(false)

const isResetConfirmOpen = ref(false)

const resetPermissions = () => {
  if (hasResettableGrant(props.tableId)) isResetConfirmOpen.value = true
}

const onConfirmReset = async () => {
  isResetting.value = true

  try {
    await resetTable(props.tableId)
    isResetConfirmOpen.value = false
    message.success(t('objects.permissions.permissionsReset'))
  } catch (e: any) {
    message.error(await extractSdkResponseErrorMsg(e))
  } finally {
    isResetting.value = false
  }
}

defineExpose({ resetPermissions })
</script>

<template>
  <div class="nc-permissions-modal-content flex flex-col gap-6 h-full overflow-auto nc-scrollbar-thin px-6 py-4">
    <div v-for="section of sections" :key="section.title" class="nc-permission-section flex flex-col gap-3">
      <div class="text-base font-semibold text-nc-content-gray">{{ section.title }}</div>

      <div class="flex gap-x-4 gap-y-3" :class="layout === 'stacked' ? 'flex-row flex-wrap' : 'flex-col'">
        <div
          v-for="key of section.keys"
          :key="key"
          class="nc-permission-row flex flex-col gap-2"
          :data-testid="`nc-permission-row-${key}`"
        >
          <div class="flex gap-2" :class="layout === 'stacked' ? 'flex-col' : 'items-center justify-between gap-4'">
            <div class="flex flex-col min-w-0">
              <div class="text-nc-content-gray">{{ PermissionMeta[key].label }}</div>
              <div v-if="isReadOnlyKey(key)" class="text-xs text-nc-content-gray-muted">
                {{ $t('objects.permissions.visibilityOwnerOnly') }}
              </div>
            </div>

            <PermissionsOptionSelect
              :value="optionValue(tableId, key)"
              :options="TABLE_PERMISSION_OPTIONS[key]"
              :default-value="TABLE_PERMISSION_DEFAULT_OPTION[key]"
              :disabled="isReadOnlyKey(key) || isSaving(tableId, key) || isResetting"
              :loading="isSaving(tableId, key)"
              :data-testid="`nc-permission-select-${key}`"
              wrapper-class="w-52 flex-none"
              @change="onOptionChange(tableId, key, $event)"
            />
          </div>

          <div v-if="optionValue(tableId, key) === PermissionOptionValue.SPECIFIC_USERS" class="flex flex-col gap-1">
            <div class="text-xs text-nc-content-gray-muted">{{ PermissionMeta[key].userSelectorDescription }}</div>
            <NcListUserSelector
              :value="selectedUserIds(tableId, key)"
              :users="members"
              :disabled="isReadOnlyKey(key) || isSaving(tableId, key) || isResetting"
              show-roles
              :on-change="(ids: string[]) => onUsersChange(tableId, key, ids)"
            />
          </div>

          <div
            v-if="errorFor(tableId, key)"
            class="text-xs text-nc-content-red-medium"
            :data-testid="`nc-permission-error-${key}`"
          >
            {{ errorFor(tableId, key) }}
          </div>
        </div>
      </div>
    </div>

    <NcModalConfirm
      v-model:visible="isResetConfirmOpen"
      type="warning"
      :title="$t('objects.permissions.resetTablePermissions')"
      :content="$t('objects.permissions.resetTablePermissionsDescription')"
      :ok-text="$t('activity.resetPermissions')"
      :cancel-text="$t('general.cancel')"
      :ok-props="{ type: 'danger', loading: isResetting }"
      content-class="!line-clamp-none"
      :mask-closable="!isResetting"
      @ok="onConfirmReset"
    />
  </div>
</template>
