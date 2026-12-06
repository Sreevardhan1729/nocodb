<script setup lang="ts">
import { PermissionEntity, PermissionKey } from 'nocodb-sdk'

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

const { getPermissionSummaryLabel } = usePermissions()

const { t } = useI18n()

const searchQuery = ref('')

const tables = computed(() =>
  (baseTables.value.get(props.baseId) ?? []).filter(
    (table) => !searchQuery.value || table.title?.toLowerCase().includes(searchQuery.value.toLowerCase()),
  ),
)

const columns = [
  { key: PermissionKey.TABLE_VISIBILITY, title: () => t('objects.permissions.viewTable') },
  { key: PermissionKey.TABLE_RECORD_ADD, title: () => t('objects.permissions.createRecords') },
  { key: PermissionKey.TABLE_RECORD_DELETE, title: () => t('objects.permissions.deleteRecords') },
  { key: PermissionKey.TABLE_DATA_DOWNLOAD, title: () => t('objects.permissions.downloadData') },
]

const isDialogVisible = ref(false)

const dialogTable = ref<{ id: string; title?: string }>()

const openTable = (table: { id?: string; title?: string }) => {
  if (!table.id) return

  dialogTable.value = { id: table.id, title: table.title }
  isDialogVisible.value = true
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
  <div class="nc-settings-permissions flex flex-col gap-4 h-full pt-3">
    <a-input v-model:value="searchQuery" allow-clear class="!max-w-80" :placeholder="$t('placeholder.searchProjectTree')">
      <template #prefix>
        <GeneralIcon icon="search" class="h-4 w-4 text-nc-content-gray-muted" />
      </template>
    </a-input>

    <div class="flex-1 min-h-0 overflow-auto nc-scrollbar-thin">
      <div v-if="!tables.length" class="py-10 text-center text-nc-content-gray-muted">
        {{ $t('objects.permissions.noTablesFound') }}
      </div>

      <table v-else class="w-full text-left">
        <thead class="sticky top-0 bg-nc-bg-default text-sm text-nc-content-gray-muted">
          <tr>
            <th class="py-2 pr-4 font-medium">{{ $t('objects.table') }}</th>
            <th v-for="column of columns" :key="column.key" class="py-2 pr-4 font-medium">{{ column.title() }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="table of tables"
            :key="table.id"
            class="nc-permissions-table-row cursor-pointer border-t border-nc-border-gray-light hover:bg-nc-bg-gray-extralight"
            :data-testid="`nc-permissions-row-${table.title}`"
            @click="openTable(table)"
          >
            <td class="py-3 pr-4">
              <div class="flex items-center gap-2 min-w-0">
                <GeneralTableIcon :meta="table" class="flex-none" />
                <span class="truncate font-medium text-nc-content-gray">{{ table.title }}</span>
              </div>
            </td>
            <td v-for="column of columns" :key="column.key" class="py-3 pr-4 text-sm text-nc-content-gray">
              {{ getPermissionSummaryLabel(PermissionEntity.TABLE, table.id!, column.key) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <DlgTablePermissions
      v-if="dialogTable"
      v-model:visible="isDialogVisible"
      :table-id="dialogTable.id"
      :title="dialogTable.title"
    />
  </div>
</template>
