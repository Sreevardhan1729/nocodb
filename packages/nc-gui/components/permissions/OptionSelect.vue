<script setup lang="ts">
import { PermissionOptionValue, getPermissionOption } from 'nocodb-sdk'
import type { IconMapKey } from '#imports'

interface Props {
  value: PermissionOptionValue
  options: PermissionOptionValue[]
  /** The option that means "no grant"; it gets the (DEFAULT) badge. */
  defaultValue: PermissionOptionValue
  disabled?: boolean
  loading?: boolean
  /** Hide the border until hover, for use inside table cells. */
  borderOnHover?: boolean
  wrapperClass?: string
}

const props = withDefaults(defineProps<Props>(), { wrapperClass: '' })

const emits = defineEmits<{ (e: 'change', value: PermissionOptionValue): void }>()

const isOpen = ref(false)

// Same hues as the role badges: creators blue, editors green, the rest neutral.
const colorClass = (value: PermissionOptionValue) => {
  if (value === PermissionOptionValue.CREATORS_AND_UP) return 'text-nc-content-blue-dark'
  if (value === PermissionOptionValue.EDITORS_AND_UP) return 'text-nc-content-green-dark'

  return 'text-nc-content-gray'
}

const list = computed<NcListItemType[]>(() =>
  props.options.map((value) => {
    const option = getPermissionOption(value)

    return { value, label: option?.label ?? value, description: option?.description, icon: option?.icon }
  }),
)

const active = computed(() => list.value.find((item) => item.value === props.value))

const onSelect = (value: unknown) => {
  isOpen.value = false

  if (value !== props.value) emits('change', value as PermissionOptionValue)
}
</script>

<template>
  <NcListDropdown
    v-model:is-open="isOpen"
    :disabled="disabled"
    :show-as-disabled="false"
    :border-on-hover="borderOnHover"
    :default-slot-wrapper-class="`nc-permission-option-select !px-2 ${wrapperClass}`"
  >
    <div class="flex items-center gap-2 min-w-0 flex-1" :class="colorClass(value)">
      <GeneralIcon v-if="active?.icon" :icon="active.icon as IconMapKey" class="flex-none h-4 w-4" />
      <span class="truncate text-bodyDefault">{{ active?.label }}</span>
    </div>

    <GeneralLoader v-if="loading" size="small" class="flex-none" />
    <GeneralIcon
      v-else
      icon="ncChevronDown"
      class="flex-none h-4 w-4 text-nc-content-gray-subtle transition-transform duration-200"
      :class="{ '-rotate-180': isOpen }"
    />

    <template #overlay="{ onEsc }">
      <NcList
        v-model:open="isOpen"
        :value="value"
        :list="list"
        :item-height="56"
        :min-items-for-search="8"
        class="!w-72"
        variant="default"
        item-class-name="nc-permission-option !px-3 !py-1 !h-14"
        wrapper-class-name="!h-auto"
        @update:value="onSelect"
        @escape="onEsc"
      >
        <template #listItem="{ option }">
          <div class="w-full flex items-center justify-between gap-2">
            <div class="flex flex-col min-w-0">
              <div class="flex items-center gap-2" :class="colorClass(option.value as PermissionOptionValue)">
                <GeneralIcon :icon="option.icon as IconMapKey" class="flex-none h-4 w-4" />
                <span class="text-captionDropdownDefault font-medium truncate">{{ option.label }}</span>
                <span
                  v-if="option.value === defaultValue"
                  class="flex-none text-[10px] uppercase tracking-wide text-nc-content-gray-muted"
                >
                  ({{ $t('general.default') }})
                </span>
              </div>
              <div class="ml-6 text-bodySm !font-light text-nc-content-gray-muted truncate">{{ option.description }}</div>
            </div>

            <GeneralIcon v-if="option.value === value" icon="check" class="flex-none text-nc-content-brand" />
          </div>
        </template>
      </NcList>
    </template>
  </NcListDropdown>
</template>
