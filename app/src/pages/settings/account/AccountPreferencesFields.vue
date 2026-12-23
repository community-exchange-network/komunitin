<template>
  <div class="q-gutter-y-md">
    <transfer-preferences-fields
      :settings="settings"
      :defaults="defaults"
      :indeterminate-states="!!defaults"
      @update:settings="emit('update:settings', $event)"
    />
    <toggle-item
      v-if="!defaults || typeof defaults.acceptPaymentsAfter === 'number'"
      :model-value="isEnabled(settings.acceptPaymentsAfter)"
      :label="$t('enableAcceptPaymentsAfter2w')"
      :hint="$t('enableAcceptPaymentsAfter2wHint')"
      :default-value="defaults && !!defaults.acceptPaymentsAfter"
      :toggle-indeterminate="!!defaults"
      @update:model-value="toggleAcceptPaymentsAfter"
    />
    <div class="text-label-medium-uppercase text-on-surface-medium">
      {{ $t('limits') }}
    </div>
    <slot name="limits" />
    <toggle-item
      v-if="!defaults"
      v-model="enableOnPaymentCreditLimit"
      :label="$t('enableOnPaymentCreditLimit')"
      :hint="$t('enableOnPaymentCreditLimitHint')"
    />
    <amount-input
      v-if="enableOnPaymentCreditLimit"
      :model-value="onPaymentCreditLimitValue"
      :nullable="!!defaults"
      :default-value="typeof defaults?.onPaymentCreditLimit === 'number' ? defaults.onPaymentCreditLimit : undefined"
      :currency="currency"
      :label="$t('onPaymentCreditLimit')"
      standout
      class="input-standout-light"
      @update:model-value="updateOnPaymentCreditLimit"
    />
    <div class="text-label-medium-uppercase text-on-surface-medium">
      {{ $t('privacy') }}
    </div>
    <toggle-item
      :model-value="settings.hideBalance"
      :label="$t('hideBalance')"
      :hint="$t('hideBalanceHint')"
      :default-value="defaults?.hideBalance"
      :toggle-indeterminate="!!defaults"
      @update:model-value="toggleHideBalance"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import AmountInput from '@/components/AmountInput.vue'
import TransferPreferencesFields from './TransferPreferencesFields.vue'
import ToggleItem from '@/components/ToggleItem.vue'
import type { AccountSettings, Currency } from '@/store/model'

const props = defineProps<{
  currency: Currency
  settings: AccountSettings['attributes']
  defaults?: AccountSettings['attributes']
}>()
const emit = defineEmits<{
  'update:settings': [attributes: Partial<AccountSettings['attributes']>]
}>()

const isEnabled = (value: number | false | null | undefined) => value == null ? null : !!value

// A disabled rule is false for a community and zero for a member. Null means inherit.
const ruleValue = (enabled: boolean | null, amount: number) => {
  if (enabled === null) return null
  const disabled = props.defaults ? 0 : false
  return enabled ? amount : disabled
}

const twoWeeks = 14 * 24 * 60 * 60
const toggleAcceptPaymentsAfter = (enabled: boolean | null) => {
  emit('update:settings', { acceptPaymentsAfter: ruleValue(enabled, twoWeeks) })
}

// Keep the amount when the community rule is switched off and back on.
const limit = props.settings.onPaymentCreditLimit
const onPaymentCreditLimitValue = ref(typeof limit === 'number' ? limit : (props.defaults ? null : 0))
const enableOnPaymentCreditLimit = computed({
  get: () => typeof (props.defaults ?? props.settings).onPaymentCreditLimit === 'number',
  set: (enabled: boolean) => emit('update:settings', {
    onPaymentCreditLimit: enabled ? onPaymentCreditLimitValue.value : false
  })
})
const updateOnPaymentCreditLimit = (amount: number | null) => {
  if (amount === null || amount >= 0) {
    onPaymentCreditLimitValue.value = amount
    if (enableOnPaymentCreditLimit.value) emit('update:settings', { onPaymentCreditLimit: amount })
  }
}

const toggleHideBalance = (hideBalance: boolean | null) => emit('update:settings', { hideBalance })
</script>
