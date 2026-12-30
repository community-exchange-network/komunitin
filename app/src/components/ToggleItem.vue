<template>
  <q-item
    tag="label"
    style="padding-left: 12px; padding-right: 12px;"
    :disable="disable"
  >
    <q-item-section>
      <q-item-label>
        {{ label }}
      </q-item-label>
      <q-item-label
        v-if="hint"
        caption
      >
        {{ hint }}
      </q-item-label>
      <q-item-label
        v-if="note"
        caption
        class="text-italic"
      >
        {{ note }}
      </q-item-label>
    </q-item-section>
    <q-item-section avatar>
      <override-toggle
        :model-value="override ? modelValue : effectiveValue"
        :default-value="override ? defaultValue : undefined"
        :true-value="trueValue"
        :false-value="falseValue"
        :label="label"
        :disable="disable"
        @update:model-value="emit('update:modelValue', $event)"
      />
    </q-item-section>
  </q-item>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import OverrideToggle, { type ToggleProps, type ToggleValue } from './OverrideToggle.vue'

const props = withDefaults(defineProps<ToggleProps & {
  hint?: string
  // When enabled, choosing the community default clears the override.
  override?: boolean
}>(), {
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
const note = computed(() => {
  const { defaultValue, trueValue } = props
  if (defaultValue === undefined || effectiveValue.value === defaultValue) return undefined
  return t('defaultIs', { value: defaultValue === trueValue ? t('yes') : t('no') })
})
</script>
