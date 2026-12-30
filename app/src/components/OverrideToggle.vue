<template>
  <q-toggle
    :model-value="effectiveValue"
    :true-value="trueValue"
    :false-value="falseValue"
    :aria-label="hasDefault ? withSource(label) : label"
    :disable="disable"
    class="rounded-borders"
    :class="{ 'bg-active': overridden }"
    @update:model-value="emit('update:modelValue', $event === defaultValue ? null : $event)"
  >
    <q-tooltip v-if="hasDefault">
      {{ withSource(effectiveValue === trueValue ? t('yes') : t('no')) }}
    </q-tooltip>
  </q-toggle>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

export type ToggleValue = boolean | string | number
export interface ToggleProps {
  modelValue?: ToggleValue | null
  trueValue?: ToggleValue
  falseValue?: ToggleValue
  defaultValue?: ToggleValue
  label: string
  disable?: boolean
}

/**
 * Switch for account settings that override a community default. Choosing the default
 * value emits null, so the account keeps following the default when it changes.
 * Any explicit value is highlighted, even if it currently matches the default.
 * Without a default value, it is a regular switch.
 */
const props = withDefaults(defineProps<ToggleProps>(), {
  trueValue: true,
  falseValue: false,
  modelValue: undefined,
  defaultValue: undefined
})
const emit = defineEmits<{
  'update:modelValue': [value: ToggleValue | null]
}>()

const { t } = useI18n()
const effectiveValue = computed(() => props.modelValue ?? props.defaultValue)
const hasDefault = computed(() => props.defaultValue !== undefined)
const overridden = computed(() => hasDefault.value && props.modelValue != null)
const withSource = (value: string) => overridden.value
  ? t('setForAccount', { value })
  : t('communityDefault', { value })
</script>
