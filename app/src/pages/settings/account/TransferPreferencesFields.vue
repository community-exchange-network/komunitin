<template>
  <div class="text-label-medium-uppercase text-on-surface-medium">
    {{ $t('paymentRequests') }}
  </div>
  <toggle-item
    v-for="field in fields"
    :key="field.key"
    :model-value="settings[field.key]"
    :label="field.label"
    :hint="field.hint"
    :default-value="defaults?.[field.key]"
    :override="!personal"
    @update:model-value="emit('update:settings', { [field.key]: $event })"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ToggleItem from '@/components/ToggleItem.vue'
import type { AccountSettings } from '@/store/model'

defineProps<{
  settings: AccountSettings['attributes']
  defaults?: AccountSettings['attributes']
  // Members' choices are always explicit, so later changes in the defaults can't undo them.
  personal?: boolean
}>()
const emit = defineEmits<{
  'update:settings': [attributes: Partial<AccountSettings['attributes']>]
}>()

const { t } = useI18n()
const fields = computed(() => [
  {
    key: 'acceptPaymentsAutomatically',
    label: t('acceptPaymentsAutomatically'),
    hint: t('acceptPaymentsHint')
  },
  {
    key: 'acceptExternalPaymentsAutomatically',
    label: t('acceptExternalPaymentsAutomatically'),
    hint: t('acceptExternalPaymentsAutomaticallyHint')
  }
] as const)
</script>
