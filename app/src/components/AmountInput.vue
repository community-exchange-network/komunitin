<template>
  <q-input 
    :model-value="amount"
    @update:model-value="updateAmount"
    name="amount"
    :label="$t('amountIn', {currency: currency.attributes.namePlural})"
    standout
    class="input-standout-light"
    :required="!nullable"
    :placeholder="formatAmount(defaultValue)"
    :stack-label="defaultValue !== undefined"
    :rules="[v => v ? amountValid(v) || $t('ErrorInvalidAmount') : nullable || $t('fieldRequired')]"
    @blur="format"
  >
    <template #append>
      <span class="text-body-large text-on-surface-medium">{{ currency.attributes.symbol }}</span>
    </template>
  </q-input>
</template>
<script setup lang="ts">
import { ref, watch } from "vue"
import { parseAmount } from "@/plugins/FormatCurrency"
import type { Currency } from "@/store/model"

const props = defineProps<{
  modelValue: number | null | undefined,
  nullable?: boolean,
  defaultValue?: number,
  currency: Currency
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: number | null): void
}>()

const amountValid = (value: string) => {
  const amount = parseAmount(value, props.currency)
  return amount !== false && amount >= 0
}
// Not using FormatCurrency because FormatCurrency localizes the number but poarseAmount does not
// recognizes localized numeric strings.
const formatAmount = (value: number | null | undefined) => {
  return value == null ? "" :
    (value / 10 ** props.currency.attributes.scale).toFixed(props.currency.attributes.decimals)
}

const amount = ref<string>(formatAmount(props.modelValue))

const updateAmount = (value: string | number | null) => {
  amount.value = String(value ?? '')
  const numeric = parseAmount(amount.value, props.currency)
  if (amount.value === '' && props.nullable) {
    emit('update:modelValue', null)
  } else if (numeric !== false) {
    emit('update:modelValue', numeric)
  }
}
watch(() => props.modelValue, (value) => {
  // Only update the input if the value is really different (not just differently formatted)
  const current = parseAmount(amount.value, props.currency)
  if (current != value) {
    amount.value = formatAmount(value)
  }
})
const format = () => {
  const numeric = parseAmount(amount.value, props.currency)
  const formatted = formatAmount(numeric === false ? undefined : numeric)
  if (formatted !== amount.value) {
    updateAmount(formatted)
  }
}

</script>
