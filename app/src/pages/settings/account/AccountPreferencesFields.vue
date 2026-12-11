<template>
  <div class="q-gutter-y-md">
    <div class="text-label-medium-uppercase text-on-surface-medium">
      {{ $t('paymentRequests') }}
    </div>
    <toggle-item
      :model-value="settings.acceptPaymentsAutomatically"
      :label="$t('acceptPaymentsAutomatically')"
      :hint="$t('acceptPaymentsHint')"
      :default-value="defaults?.acceptPaymentsAutomatically"
      :toggle-indeterminate="indeterminateStates"
      @update:model-value="emit('update:settings', { acceptPaymentsAutomatically: $event })"
    />
    <toggle-item
      v-if="isAdmin"
      :model-value="enableAcceptPaymentsAfter"
      :label="$t('enableAcceptPaymentsAfter2w')"
      :hint="$t('enableAcceptPaymentsAfter2wHint')"
      :default-value="defaults && !!defaults.acceptPaymentsAfter"
      :toggle-indeterminate="indeterminateStates"
      @update:model-value="enableAcceptPaymentsAfter = $event"
    />
    <toggle-item
      :model-value="settings.acceptExternalPaymentsAutomatically"
      :label="$t('acceptExternalPaymentsAutomatically')"
      :hint="$t('acceptExternalPaymentsAutomaticallyHint')"
      :default-value="defaults?.acceptExternalPaymentsAutomatically"
      :toggle-indeterminate="indeterminateStates"
      @update:model-value="emit('update:settings', { acceptExternalPaymentsAutomatically: $event })"
    />
    <div
      v-if="isAdmin"
      class="text-label-medium-uppercase text-on-surface-medium"
    >
      {{ $t('limits') }}
    </div>
    <input-update
      v-if="isAdmin && limits"
      :model-value="creditLimit ?? 0"
      :loading="creditLimitLoading"
      @update:model-value="emit('update:creditLimit', Number($event))"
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
      v-if="isAdmin && limits"
      :model-value="maximumBalance || 0"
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
      v-if="isAdmin"
      :model-value="enableOnPaymentCreditLimit"
      @update:model-value="toggleCreditOnTransfer"
      :label="$t('enableOnPaymentCreditLimit')"
      :hint="$t('enableOnPaymentCreditLimitHint')"
      :toggle-indeterminate="indeterminateStates"
      :default-value="defaults && !!defaults.onPaymentCreditLimit"
    />
    <amount-input
      v-if="isAdmin"
      :model-value="onPaymentCreditLimitValue"
      @update:model-value="updateCreditOnTransfer"
      :currency="currency"
      :label="$t('onPaymentCreditLimit')"
      standout
      class="input-standout-light"
      :disable="!enableOnPaymentCreditLimit"
    />
    <div
      v-if="isAdmin"
      class="text-label-medium-uppercase text-on-surface-medium"
    >
      {{ $t('privacy') }}
    </div>
    <toggle-item
      v-if="isAdmin"
      :model-value="settings.hideBalance"
      :label="$t('hideBalance')"
      :hint="$t('hideBalanceHint')"
      :default-value="defaults?.hideBalance"
      :toggle-indeterminate="indeterminateStates"
      @update:model-value="emit('update:settings', { hideBalance: $event })"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useStore } from 'vuex'
import AmountInput from '@/components/AmountInput.vue'
import InputUpdate from '@/components/InputUpdate.vue'
import ToggleItem from '@/components/ToggleItem.vue'
import type { AccountSettings, Currency } from '@/store/model'

const props = defineProps<{
  currency: Currency
  settings: AccountSettings['attributes']
  defaults?: AccountSettings['attributes']
  creditLimit?: number
  creditLimitLoading?: boolean
  maximumBalance?: number | false
  maximumBalanceLoading?: boolean
  indeterminateStates?: boolean
  limits?: boolean
}>()
const emit = defineEmits<{
  'update:settings': [attributes: Partial<AccountSettings['attributes']>]
  'update:creditLimit': [value: number]
  'update:maximumBalance': [value: number | false]
}>()

const store = useStore()
const isAdmin = computed(() => store.getters.isAdmin || store.getters.isSuperadmin)

// Numeric account overrides use zero to disable a rule. Community switches use false.
const disabledRule = props.defaults ? 0 : false
const enableAcceptPaymentsAfter = computed({
  get: () => props.settings.acceptPaymentsAfter == null ? null : !!props.settings.acceptPaymentsAfter,
  set: (enabled: boolean | null) => emit('update:settings', {
    acceptPaymentsAfter: enabled === null ? null : enabled ? 14 * 24 * 60 * 60 : disabledRule
  })
})

const limit = props.settings.onPaymentCreditLimit
const enableOnPaymentCreditLimit = ref(limit == null ? null : !!limit)
const onPaymentCreditLimitValue = ref(limit || props.defaults?.onPaymentCreditLimit || 0)
const toggleCreditOnTransfer = (enabled: boolean | null) => {
  enableOnPaymentCreditLimit.value = enabled
  if (!enabled || onPaymentCreditLimitValue.value > 0) {
    emit('update:settings', {
      onPaymentCreditLimit: enabled === null ? null : enabled ? onPaymentCreditLimitValue.value : disabledRule
    })
  }
}
const updateCreditOnTransfer = (amount: number) => {
  if (enableOnPaymentCreditLimit.value && amount >= 0 && amount !== onPaymentCreditLimitValue.value) {
    onPaymentCreditLimitValue.value = amount
    emit('update:settings', { onPaymentCreditLimit: amount })
  }
}
</script>
