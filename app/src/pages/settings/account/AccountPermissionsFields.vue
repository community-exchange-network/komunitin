<template>
  <div class="q-gutter-y-md">
    <template v-for="section in sections" :key="section.id">
      <div class="text-label-medium-uppercase text-on-surface-medium">
        {{ section.label }}
      </div>
      <toggle-item
        v-for="field in section.fields"
        :key="field.key"
        :model-value="settings[field.key]"
        :label="field.label"
        :hint="field.hint"
        :default-value="defaults?.[field.key]"
        :toggle-indeterminate="!!defaults"
        @update:model-value="emit('update:settings', { [field.key]: $event })"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ToggleItem from '@/components/ToggleItem.vue'
import type { AccountSettings } from '@/store/model'

defineProps<{
  settings: AccountSettings['attributes']
  defaults?: AccountSettings['attributes']
}>()
const emit = defineEmits<{
  'update:settings': [attributes: Partial<AccountSettings['attributes']>]
}>()

const { t } = useI18n()
const sections = computed(() => [
  {
    id: 'directions',
    label: t('transferDirections'),
    fields: [
      { key: 'allowPayments', label: t('allowPayments'), hint: t('allowPaymentsHint') },
      { key: 'allowPaymentRequests', label: t('allowPaymentRequests'), hint: t('allowPaymentRequestsHint') },
      { key: 'allowExternalPayments', label: t('allowExternalPayments'), hint: t('allowExternalPaymentsHint') },
      { key: 'allowExternalPaymentRequests', label: t('allowExternalPaymentRequests'), hint: t('allowExternalPaymentRequestsHint') }
    ]
  },
  {
    id: 'methods',
    label: t('transferMethods'),
    fields: [
      { key: 'allowSimplePayments', label: t('allowSimplePayments'), hint: t('allowSimplePaymentsHint') },
      { key: 'allowSimplePaymentRequests', label: t('allowSimplePaymentRequests'), hint: t('allowSimplePaymentRequestsHint') },
      { key: 'allowQrPayments', label: t('allowQrPayments'), hint: t('allowQrPaymentsHint') },
      { key: 'allowQrPaymentRequests', label: t('allowQrPaymentRequests'), hint: t('allowQrPaymentRequestsHint') },
      { key: 'allowTagPayments', label: t('allowTagPayments'), hint: t('allowTagPaymentsHint') },
      { key: 'allowTagPaymentRequests', label: t('allowTagPaymentRequests'), hint: t('allowTagPaymentRequestsHint') },
      { key: 'allowMultiplePayments', label: t('allowMultiplePayments'), hint: t('allowMultiplePaymentsHint') },
      { key: 'allowMultiplePaymentRequests', label: t('allowMultiplePaymentRequests'), hint: t('allowMultiplePaymentRequestsHint') }
    ]
  }
] as const)
</script>
