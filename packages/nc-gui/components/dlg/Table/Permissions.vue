<script lang="ts" setup>
const props = defineProps<{
  visible: boolean
  tableId: string
  title?: string
}>()

const emits = defineEmits(['update:visible'])

const visible = useVModel(props, 'visible', emits)

const { base } = storeToRefs(useBase())

const { baseTables } = storeToRefs(useTablesStore())

// For the table icon only; the title comes from the caller.
const table = computed(() => (baseTables.value.get(base.value?.id ?? '') ?? []).find((t) => t.id === props.tableId))

const permissionsRef = ref<{ resetPermissions: () => void }>()
</script>

<template>
  <NcModal v-model:visible="visible" size="small" height="auto" :show-separator="false">
    <template #header>
      <div class="flex items-center gap-2 text-base font-semibold text-nc-content-gray">
        <GeneralIcon icon="ncLock" class="h-4 w-4 flex-none" />
        <span class="truncate">{{ $t('objects.permissions.tablePermissions') }}</span>
        <span
          v-if="title"
          class="flex items-center gap-1.5 min-w-0 px-2 py-0.5 rounded-md bg-nc-bg-gray-light text-sm font-medium text-nc-content-gray-subtle"
        >
          <GeneralTableIcon :meta="table" class="flex-none" />
          <span class="truncate">{{ title }}</span>
        </span>
      </div>
    </template>

    <PermissionsModalContent v-if="tableId" ref="permissionsRef" :table-id="tableId" class="!px-0" />

    <div class="flex items-center justify-between gap-2 pt-2">
      <NcButton v-e="['c:table:permissions:reset']" type="secondary" size="small" @click="permissionsRef?.resetPermissions()">
        <div class="flex items-center gap-1.5">
          <GeneralIcon icon="ncRotateCcw" class="h-4 w-4" />
          {{ $t('activity.resetPermissions') }}
        </div>
      </NcButton>
      <NcButton type="primary" size="small" @click="visible = false">{{ $t('general.close') }}</NcButton>
    </div>
  </NcModal>
</template>
