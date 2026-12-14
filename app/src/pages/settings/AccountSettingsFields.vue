<template>
  <div class="q-gutter-y-md">
    <div 
      v-if="['allowPayments', 'allowPaymentRequests', 'allowExternalPayments', 'allowExternalPaymentRequests'].some(show)"
      class="text-label-medium-uppercase text-on-surface-medium"
    >
      {{ $t('transferDirections') }}
    </div>
    <toggle-item 
      v-if="show('allowPayments')"
      :model-value="settings.allowPayments"
      :label="$t('allowPayments')"
      :hint="$t('allowPaymentsHint')"
      :default-value="def?.allowPayments"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowPayments = $event"
    />
    <toggle-item 
      v-if="show('allowPaymentRequests')"
      :model-value="settings.allowPaymentRequests"
      :label="$t('allowPaymentRequests')"
      :hint="$t('allowPaymentRequestsHint')"
      :default-value="def?.allowPaymentRequests"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowPaymentRequests = $event"
    />
    <toggle-item
      v-if="show('allowExternalPayments')"
      :model-value="settings.allowExternalPayments"
      :label="$t('allowExternalPayments')"
      :hint="$t('allowExternalPaymentsHint')"
      :default-value="def?.allowExternalPayments"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowExternalPayments = $event"
    />
    <toggle-item
      v-if="show('allowExternalPaymentRequests')"
      :model-value="settings.allowExternalPaymentRequests"
      :label="$t('allowExternalPaymentRequests')"
      :hint="$t('allowExternalPaymentRequestsHint')"
      :default-value="def?.allowExternalPaymentRequests"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowExternalPaymentRequests = $event"
    />
    <div 
      v-if="['allowSimplePayments', 'allowSimplePaymentRequests', 'allowQrPayments', 'allowQrPaymentRequests', 'allowTagPayments', 'allowTagPaymentRequests', 'allowMultiplePayments', 'allowMultiplePaymentRequests'].some(show)"
      class="text-label-medium-uppercase text-on-surface-medium"
    >
      {{ $t('transferMethods') }}
    </div>
    <toggle-item
      v-if="show('allowSimplePayments')"
      :model-value="settings.allowSimplePayments"
      :label="$t('allowSimplePayments')"
      :hint="$t('allowSimplePaymentsHint')"
      :default-value="def?.allowSimplePayments"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowSimplePayments = $event"
    />
    <toggle-item
      v-if="show('allowSimplePaymentRequests')"
      :model-value="settings.allowSimplePaymentRequests"
      :label="$t('allowSimplePaymentRequests')"
      :hint="$t('allowSimplePaymentRequestsHint')"
      :default-value="def?.allowSimplePaymentRequests"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowSimplePaymentRequests = $event"
    />
    <toggle-item
      v-if="show('allowQrPayments')"
      :model-value="settings.allowQrPayments"
      :label="$t('allowQrPayments')"
      :hint="$t('allowQrPaymentsHint')"
      :default-value="def?.allowQrPayments"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowQrPayments = $event"
    />
    <toggle-item
      v-if="show('allowQrPaymentRequests')"
      :model-value="settings.allowQrPaymentRequests"
      :label="$t('allowQrPaymentRequests')"
      :hint="$t('allowQrPaymentRequestsHint')"
      :default-value="def?.allowQrPaymentRequests"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowQrPaymentRequests = $event"
    />
    <toggle-item
      v-if="show('allowTagPayments')"
      :model-value="settings.allowTagPayments"
      :label="$t('allowTagPayments')"
      :hint="$t('allowTagPaymentsHint')"
      :default-value="def?.allowTagPayments"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowTagPayments = $event"
    />
    <toggle-item
      v-if="show('allowTagPaymentRequests')"
      :model-value="settings.allowTagPaymentRequests"
      :label="$t('allowTagPaymentRequests')"
      :hint="$t('allowTagPaymentRequestsHint')"
      :default-value="def?.allowTagPaymentRequests"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowTagPaymentRequests = $event"
    />
    <toggle-item
      v-if="show('allowMultiplePayments')"
      :model-value="settings.allowMultiplePayments"
      :label="$t('allowMultiplePayments')"
      :hint="$t('allowMultiplePaymentsHint')"
      :default-value="def?.allowMultiplePayments"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowMultiplePayments = $event"
    />
    <toggle-item
      v-if="show('allowMultiplePaymentRequests')"
      :model-value="settings.allowMultiplePaymentRequests"
      :label="$t('allowMultiplePaymentRequests')"
      :hint="$t('allowMultiplePaymentRequestsHint')"
      :default-value="def?.allowMultiplePaymentRequests"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.allowMultiplePaymentRequests = $event"
    />
    <div 
      v-if="['acceptPaymentsAutomatically', 'acceptPaymentsAfter', 'acceptExternalPaymentsAutomatically'].some(show)"
      class="text-label-medium-uppercase text-on-surface-medium"
    >
      {{ $t('paymentRequests') }}
    </div>
    <toggle-item 
      v-if="show('acceptPaymentsAutomatically')"
      :model-value="settings.acceptPaymentsAutomatically"
      :label="$t('acceptPaymentsAutomatically')"
      :hint="$t('acceptPaymentsHint')"
      :default-value="def?.acceptPaymentsAutomatically"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.acceptPaymentsAutomatically = $event"
    />
    <toggle-item
      v-if="show('acceptPaymentsAfter')"
      :model-value="enableAcceptPaymentsAfter"
      :label="$t('enableAcceptPaymentsAfter2w')"
      :hint="$t('enableAcceptPaymentsAfter2wHint')"
      :default-value="isAccount ? !!def!.acceptPaymentsAfter : undefined"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="enableAcceptPaymentsAfter = $event"
    />
    <toggle-item
      v-if="show('acceptExternalPaymentsAutomatically')"
      :model-value="settings.acceptExternalPaymentsAutomatically"
      :label="$t('acceptExternalPaymentsAutomatically')"
      :hint="$t('acceptExternalPaymentsAutomaticallyHint')"
      :default-value="def?.acceptExternalPaymentsAutomatically"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.acceptExternalPaymentsAutomatically = $event"
    />
    <div 
      v-if="['creditLimit', 'maximumBalance', 'onPaymentCreditLimit'].some(show)"
      class="text-label-medium-uppercase text-on-surface-medium"
    >
      {{ $t('limits') }}
    </div>
    <input-update
      v-if="show('creditLimit')"
      :model-value="props.creditLimit ?? 0"
      :loading="creditLimitLoading"
      @update:model-value="emit('update:creditLimit', $event)"
    >
      <template #default="{modelValue, updateModelValue}">
        <amount-input
          :model-value="modelValue"
          :currency="currency"
          :label="$t('creditLimit')"
          :hint="$t('creditLimitHint')"
          hide-bottom-space
          standout
          class="input-standout-light"
          @update:model-value="updateModelValue"
        />
      </template>
    </input-update>
    <input-update
      v-if="show('maximumBalance')"
      :model-value="props.maximumBalance || 0"
      :loading="maximumBalanceLoading"
      @update:model-value="emit('update:maximumBalance', Number($event) || false)"
    >
      <template #default="{modelValue, updateModelValue}">
        <amount-input
          :model-value="modelValue"
          :currency="currency"
          :label="$t('maximumBalance')"
          :hint="$t('maximumBalanceHint')"
          hide-bottom-space
          standout
          class="input-standout-light"
          @update:model-value="updateModelValue"
        />
      </template>
    </input-update>
    <toggle-item
      v-if="!isAccount && show('onPaymentCreditLimit')"
      v-model="enableOnPaymentCreditLimit"
      :label="$t('enableOnPaymentCreditLimit')"
      :hint="$t('enableOnPaymentCreditLimitHint')"
    />
    <amount-input
      v-if="show('onPaymentCreditLimit') && enableOnPaymentCreditLimit"
      :model-value="onPaymentCreditLimitValue"
      @update:model-value="updateOnPaymentCreditLimit"
      :nullable="isAccount"
      :default-value="typeof def?.onPaymentCreditLimit === 'number' ? def.onPaymentCreditLimit : undefined"
      :currency="currency"
      :label="$t('onPaymentCreditLimit')"
      standout
      class="input-standout-light"
    />
    <div 
      v-if="['hideBalance'].some(show)"
      class="text-label-medium-uppercase text-on-surface-medium"
    >
      {{ $t('privacy') }}
    </div>
    <toggle-item
      v-if="show('hideBalance')"
      :model-value="settings.hideBalance"
      :label="$t('hideBalance')"
      :hint="$t('hideBalanceHint')"
      :default-value="def?.hideBalance"
      :toggle-indeterminate="props.indeterminateStates"
      @update:model-value="settings.hideBalance = $event"
    />
  </div>
  
</template>
<script setup lang="ts">
/**
 * This component shows the UI for editing the account settings and also the
 * account credit limit and maximum balance. It is meant to be used either by
 * the admin or the account owner, and also for editing the part of the 
 * currency settings that are defaults for account settings.
 */
import ToggleItem from "@/components/ToggleItem.vue"
import AmountInput from "@/components/AmountInput.vue"
import InputUpdate from "@/components/InputUpdate.vue"

import type { AccountSettings, Currency } from "@/store/model"
import { ref, watch, computed } from "vue"
import { useStore } from "vuex"

const props = defineProps<{
  currency: Currency

  creditLimit?: number,
  creditLimitLoading?: boolean,

  maximumBalance?: number | false,
  maximumBalanceLoading?: boolean,

  settings: AccountSettings,
  defaults?: AccountSettings,

  indeterminateStates?: boolean,

  limits?: boolean,
}>()

const emit = defineEmits<{
  (e: 'update:creditLimit', value: number): void
  (e: 'update:maximumBalance', value: number | false): void
  (e: 'update:settings', value: AccountSettings): void
}>()

// In future this list could be configurable by the currency.
const userEditableSettings = [
  "acceptPaymentsAutomatically",
  // "acceptPaymentsWhitelist", 
  "acceptExternalPaymentsAutomatically",
  // "tags"
]

// Settings controlled by the limits prop.
const limitsSettings = [
  "creditLimit",
  "maximumBalance",
]

const store = useStore()
const isAdmin = computed(() => store.getters.isAdmin || store.getters.isSuperadmin)
const def = computed(() => props.defaults?.attributes)
// Only the account form receives community defaults.
const isAccount = computed(() => !!def.value)

const show = (key: string) => {
  if (limitsSettings.includes(key) && !props.limits) {
    return false
  }
  if (!isAdmin.value && !userEditableSettings.includes(key)) {
    return false
  }
  if (isAccount.value && key === 'acceptPaymentsAfter') {
    // A zero delay still allows an account to opt in. False disables it community-wide.
    return typeof def.value?.acceptPaymentsAfter === 'number'
  }
  return true
}

const settings = ref({ ...props.settings.attributes })
// Numeric account overrides use zero to disable a rule. Community switches use false.
const disabledRule = isAccount.value ? 0 : false

const enableAcceptPaymentsAfter = computed({
  get: () => settings.value.acceptPaymentsAfter == null ? null : !!settings.value.acceptPaymentsAfter,
  set: (enabled: boolean | null) => {
    settings.value.acceptPaymentsAfter = enabled === null ? null : enabled ? 14 * 24 * 60 * 60 : disabledRule
  }
})

// Keep the amount when the community rule is switched off and back on.
const initialOnPaymentCreditLimitValue = typeof settings.value.onPaymentCreditLimit === 'number'
  ? settings.value.onPaymentCreditLimit
  : (isAccount.value ? null : 0)
const onPaymentCreditLimitValue = ref(initialOnPaymentCreditLimitValue)

const enableOnPaymentCreditLimit = computed({
  // Depends always on the community value
  get: () => typeof (def.value ?? settings.value).onPaymentCreditLimit === 'number',
  set: (enabled: boolean) => {
    settings.value.onPaymentCreditLimit = enabled ? onPaymentCreditLimitValue.value : false
  }
})
const updateOnPaymentCreditLimit = (amount: number | null) => {
  if (amount === null || amount >= 0) {
    onPaymentCreditLimitValue.value = amount
    if (enableOnPaymentCreditLimit.value) settings.value.onPaymentCreditLimit = amount
  }
}

watch(settings, (value) => {
  emit('update:settings', {
    ...props.settings,
    attributes: {
      ...value
    }
  })
}, {deep: true})

</script>
