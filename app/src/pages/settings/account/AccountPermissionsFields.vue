<template>
  <div>
    <div class="row q-col-gutter-x-md q-pb-sm text-body-medium text-on-surface gt-xs">
      <div class="col-4">{{ t('permission') }}</div>
      <div v-for="direction in directions" :key="direction" class="col-4 q-pl-lg">{{ direction }}</div>
    </div>
    <template v-for="section in sections" :key="section.id">
      <div class="text-label-medium-uppercase text-on-surface-medium q-pt-md q-pb-sm">
        {{ section.label }}
      </div>
      <template v-for="row in section.rows" :key="row.id">
        <div class="row items-center q-col-gutter-x-md q-py-sm">
          <div class="col-12 col-sm-4">
            <div>{{ row.label }}</div>
            <div class="text-body-small text-on-surface-medium">{{ row.hint }}</div>
          </div>
          <div v-for="(field, index) in row.fields" :key="field.key" class="col-6 col-sm-4">
            <div class="lt-sm q-pt-sm q-pl-sm text-body-medium text-on-surface">{{ directions[index] }}</div>
            <override-toggle
              :model-value="settings[field.key]"
              :default-value="defaults?.[field.key]"
              :label="field.label"
              @update:model-value="emit('update:settings', { [field.key]: $event })"
            />
          </div>
        </div>
        <q-separator />
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import OverrideToggle from '@/components/OverrideToggle.vue'
import type { AccountSettings } from '@/store/model'

defineProps<{
  settings: AccountSettings['attributes']
  defaults?: AccountSettings['attributes']
}>()
const emit = defineEmits<{
  'update:settings': [attributes: Partial<AccountSettings['attributes']>]
}>()

const { t } = useI18n()
const directions = computed(() => [t('allowPayments'), t('allowPaymentRequests')])
// Fields follow the order of directions. Their labels name each switch for assistive technologies.
const sections = computed(() => [
  {
    id: 'directions',
    label: t('transferDirections'),
    rows: [
      {
        id: 'local',
        label: t('group'),
        hint: t('permissionLocalHint'),
        fields: [
          { key: 'allowPayments', label: t('allowPayments') },
          { key: 'allowPaymentRequests', label: t('allowPaymentRequests') }
        ]
      },
      {
        id: 'external',
        label: t('permissionExternal'),
        hint: t('permissionExternalHint'),
        fields: [
          { key: 'allowExternalPayments', label: t('allowExternalPayments') },
          { key: 'allowExternalPaymentRequests', label: t('allowExternalPaymentRequests') }
        ]
      }
    ]
  },
  {
    id: 'methods',
    label: t('transferMethods'),
    rows: [
      {
        id: 'simple',
        label: t('permissionSimple'),
        hint: t('permissionSimpleHint'),
        fields: [
          { key: 'allowSimplePayments', label: t('allowSimplePayments') },
          { key: 'allowSimplePaymentRequests', label: t('allowSimplePaymentRequests') }
        ]
      },
      {
        id: 'qr',
        label: 'QR',
        hint: t('permissionQrHint'),
        fields: [
          { key: 'allowQrPayments', label: t('allowQrPayments') },
          { key: 'allowQrPaymentRequests', label: t('allowQrPaymentRequests') }
        ]
      },
      {
        id: 'nfc',
        label: 'NFC',
        hint: t('permissionTagHint'),
        fields: [
          { key: 'allowTagPayments', label: t('allowTagPayments') },
          { key: 'allowTagPaymentRequests', label: t('allowTagPaymentRequests') }
        ]
      },
      {
        id: 'multiple',
        label: t('permissionMultiple'),
        hint: t('permissionMultipleHint'),
        fields: [
          { key: 'allowMultiplePayments', label: t('allowMultiplePayments') },
          { key: 'allowMultiplePaymentRequests', label: t('allowMultiplePaymentRequests') }
        ]
      }
    ]
  }
] as const)
</script>
