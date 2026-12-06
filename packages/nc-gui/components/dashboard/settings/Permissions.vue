<script setup lang="ts">
import { PermissionKey } from 'nocodb-sdk'
import type { PermissionOptionValue } from 'nocodb-sdk'
import type { TablePermissionKey } from '~/composables/useTablePermissionEditor'

interface Props {
  state?: string
  baseId: string
  reload?: boolean
  active?: boolean
}

const props = withDefaults(defineProps<Props>(), { active: true })

defineEmits(['update:state', 'update:reload'])

const tablesStore = useTablesStore()

const { baseTables } = storeToRefs(tablesStore)

const { isReadOnlyKey, optionValue, isSaving, errorFor, onOptionChange } = useTablePermissionEditor()

const { t } = useI18n()

const searchQuery = ref('')

const allTables = computed(() => baseTables.value.get(props.baseId) ?? [])

const tables = computed(() =>
  allTables.value.filter((table) => !searchQuery.value || table.title?.toLowerCase().includes(searchQuery.value.toLowerCase())),
)

const columns = [
  { key: PermissionKey.TABLE_VISIBILITY, title: () => t('objects.permissions.viewTable') },
  { key: PermissionKey.TABLE_RECORD_ADD, title: () => t('objects.permissions.createRecords') },
  { key: PermissionKey.TABLE_RECORD_DELETE, title: () => t('objects.permissions.deleteRecords') },
  { key: PermissionKey.TABLE_DATA_DOWNLOAD, title: () => t('objects.permissions.downloadData') },
] as const

const gridClass = 'grid grid-cols-[minmax(0,1.3fr)_repeat(4,minmax(0,1fr))] items-center gap-3 px-4'

// The table whose settings are open, in place of the list.
const selectedTableId = ref<string>()

const selectedTable = computed(() => allTables.value.find((table) => table.id === selectedTableId.value))

const detailRef = ref<{ resetPermissions: () => void }>()

const onCellChange = async (tableId: string, key: TablePermissionKey, value: PermissionOptionValue) => {
  // "Specific users" needs a member picker, which the detail view has.
  const needsMembers = await onOptionChange(tableId, key, value)

  if (needsMembers) selectedTableId.value = tableId
}

watch(
  () => [props.active, props.baseId],
  () => {
    if (props.active && props.baseId) tablesStore.loadProjectTables(props.baseId)
  },
  { immediate: true },
)
</script>

<template>
  <div class="nc-settings-permissions nc-shell-gutter flex flex-col gap-4 h-full pt-3 pb-6">
    <!-- Detail view of one table -->
    <template v-if="selectedTable">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-3 min-w-0">
          <NcButton type="text" size="small" class="!bg-nc-bg-brand !text-nc-content-brand" @click="selectedTableId = undefined">
            <GeneralIcon icon="ncArrowLeft" class="h-4 w-4" />
          </NcButton>
          <div class="flex items-center gap-2 min-w-0">
            <GeneralTableIcon :meta="selectedTable" class="flex-none" />
            <span class="truncate font-medium text-nc-content-gray">{{ selectedTable.title }}</span>
          </div>
        </div>

        <NcButton v-e="['c:table:permissions:reset']" type="secondary" size="small" @click="detailRef?.resetPermissions()">
          <div class="flex items-center gap-1.5">
            <GeneralIcon icon="ncRotateCcw" class="h-4 w-4" />
            {{ $t('activity.resetPermissions') }}
          </div>
        </NcButton>
      </div>

      <div class="flex-1 min-h-0">
        <PermissionsModalContent ref="detailRef" :table-id="selectedTable.id!" layout="stacked" class="!px-0" />
      </div>
    </template>

    <!-- List of all tables -->
    <template v-else>
      <a-input v-model:value="searchQuery" allow-clear class="!max-w-80" :placeholder="$t('placeholder.searchProjectTree')">
        <template #prefix>
          <GeneralIcon icon="search" class="h-4 w-4 text-nc-content-gray-muted" />
        </template>
      </a-input>

      <div class="flex-1 min-h-0 overflow-auto nc-scrollbar-thin">
        <div v-if="!tables.length" class="py-10 text-center text-nc-content-gray-muted">
          {{ $t('objects.permissions.noTablesFound') }}
        </div>

        <div v-else class="border-1 border-nc-border-gray-medium rounded-lg overflow-hidden">
          <div :class="gridClass" class="h-11 bg-nc-bg-gray-extralight text-sm text-nc-content-gray-muted">
            <div>{{ $t('objects.table') }}</div>
            <div v-for="column of columns" :key="column.key">{{ column.title() }}</div>
          </div>

          <div
            v-for="table of tables"
            :key="table.id"
            :class="gridClass"
            class="nc-permissions-table-row min-h-14 py-2 border-t border-nc-border-gray-light"
            :data-testid="`nc-permissions-row-${table.title}`"
          >
            <div
              class="flex items-center gap-2 min-w-0 cursor-pointer hover:text-nc-content-brand"
              @click="selectedTableId = table.id"
            >
              <GeneralTableIcon :meta="table" class="flex-none" />
              <span class="truncate font-medium text-nc-content-gray">{{ table.title }}</span>
            </div>

            <div v-for="column of columns" :key="column.key" class="flex flex-col gap-1 min-w-0">
              <PermissionsOptionSelect
                :value="optionValue(table.id!, column.key)"
                :options="TABLE_PERMISSION_OPTIONS[column.key]"
                :default-value="TABLE_PERMISSION_DEFAULT_OPTION[column.key]"
                :disabled="isReadOnlyKey(column.key) || isSaving(table.id!, column.key)"
                :loading="isSaving(table.id!, column.key)"
                border-on-hover
                wrapper-class="w-full"
                @change="onCellChange(table.id!, column.key, $event)"
              />
              <div v-if="errorFor(table.id!, column.key)" class="text-xs text-nc-content-red-medium truncate">
                {{ errorFor(table.id!, column.key) }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
