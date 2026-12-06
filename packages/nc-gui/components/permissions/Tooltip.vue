<script lang="ts" setup>
import { PermissionKey } from 'nocodb-sdk'
import type { PermissionEntity } from 'nocodb-sdk'
import type { TooltipPlacement } from 'ant-design-vue/lib/tooltip'

interface Props {
  entity: PermissionEntity
  entityId?: string // required for permission check otherwise it will always return true
  permission: PermissionKey
  title?: string
  description?: string
  placement?: TooltipPlacement
  showIcon?: boolean
  /** Kept for existing callers: the pointer-events wrapper already gives a denied action a hover target. */
  showOverlay?: boolean
  /** Tooltip for the allowed state, e.g. a shortcut hint. */
  defaultTooltip?: string
  /** Block clicks on a denied action, so the wrapper (not a disabled control) receives the hover. */
  showPointerEventNone?: boolean
  /** The permission does not apply here: always allowed, and no restriction tooltip. */
  disabled?: boolean
  arrow?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  showPointerEventNone: true,
  arrow: undefined,
})

const { isAllowed: isPermissionAllowed } = usePermissions()

const { t } = useI18n()

const isAllowed = computed(
  () => props.disabled || !props.entityId || isPermissionAllowed(props.entity, props.entityId, props.permission),
)

const restriction = computed(() => {
  switch (props.permission) {
    case PermissionKey.TABLE_RECORD_ADD:
      return {
        title: t('objects.permissions.addNewRecordTooltipTitle'),
        description: t('objects.permissions.addNewRecordTooltip'),
      }
    case PermissionKey.TABLE_RECORD_DELETE:
      return {
        title: t('objects.permissions.deleteRecordTooltipTitle'),
        description: t('objects.permissions.deleteRecordTooltip'),
      }
    case PermissionKey.TABLE_DATA_DOWNLOAD:
      return {
        title: t('objects.permissions.downloadDataTooltipTitle'),
        description: t('objects.permissions.downloadDataTooltip'),
      }
    case PermissionKey.RECORD_FIELD_EDIT:
      return {
        title: t('objects.permissions.editFieldTooltipTitle'),
        description: t('objects.permissions.editFieldTooltip'),
      }
    default:
      return {
        title: t('objects.permissions.generalPermissionTooltipTitle'),
        description: t('objects.permissions.generalPermissionTooltip'),
      }
  }
})
</script>

<template>
  <!-- Allowed and nothing to say: render the slot untouched so layouts do not change. -->
  <slot v-if="isAllowed && !defaultTooltip" :is-allowed="true" />
  <NcTooltip v-else :placement="placement" :arrow="arrow">
    <template #title>
      <template v-if="isAllowed">{{ defaultTooltip }}</template>
      <div v-else class="flex flex-col gap-1 max-w-64">
        <div class="flex items-center gap-1 font-semibold">
          <GeneralIcon v-if="showIcon" icon="ncLock" class="flex-none w-3.5 h-3.5" />
          {{ title || restriction.title }}
        </div>
        <div>{{ description || restriction.description }}</div>
      </div>
    </template>
    <div :class="{ 'pointer-events-none': !isAllowed && showPointerEventNone }">
      <slot :is-allowed="isAllowed" />
    </div>
  </NcTooltip>
</template>
