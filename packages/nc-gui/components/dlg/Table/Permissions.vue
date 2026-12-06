<script lang="ts" setup>
const props = defineProps<{
  visible: boolean
  tableId: string
  title?: string
}>()

const emits = defineEmits(['update:visible'])

const visible = useVModel(props, 'visible', emits)

const permissionsRef = ref<{ resetPermissions: () => void }>()
</script>

<template>
  <NcModal v-model:visible="visible" size="medium" height="auto" :show-separator="false">
    <template #header>
      <div class="flex items-center gap-2 text-base font-semibold text-nc-content-gray">
        <GeneralIcon icon="ncLock" class="h-4 w-4 flex-none" />
        <span class="truncate">{{ $t('objects.permissions.tablePermissions') }}</span>
        <span v-if="title" class="truncate font-normal text-nc-content-gray-muted">· {{ title }}</span>
      </div>
    </template>

    <PermissionsModalContent v-if="tableId" ref="permissionsRef" :table-id="tableId" hide-section-title class="!px-0" />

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
