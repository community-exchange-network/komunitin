<template>
  <div class="text-label-medium-uppercase text-on-surface-medium">
    {{ $t('paymentRequests') }}
  </div>
  <toggle-item
    :model-value="settings.acceptPaymentsAutomatically"
    :label="$t('acceptPaymentsAutomatically')"
    :hint="$t('acceptPaymentsHint')"
    :default-value="defaults?.acceptPaymentsAutomatically"
    :toggle-indeterminate="indeterminateStates"
    @update:model-value="toggleAutomatic"
  />
  <toggle-item
    :model-value="settings.acceptExternalPaymentsAutomatically"
    :label="$t('acceptExternalPaymentsAutomatically')"
    :hint="$t('acceptExternalPaymentsAutomaticallyHint')"
    :default-value="defaults?.acceptExternalPaymentsAutomatically"
    :toggle-indeterminate="indeterminateStates"
    @update:model-value="toggleExternal"
  />
</template>

<script setup lang="ts">
import ToggleItem from '@/components/ToggleItem.vue'
import type { AccountSettings } from '@/store/model'

defineProps<{
  settings: AccountSettings['attributes']
  defaults?: AccountSettings['attributes']
  // Members choose on/off; admins may also reset to the community default.
  indeterminateStates?: boolean
}>()
const emit = defineEmits<{
  'update:settings': [attributes: Partial<AccountSettings['attributes']>]
}>()

const toggleAutomatic = (acceptPaymentsAutomatically: boolean | null) =>
  emit('update:settings', { acceptPaymentsAutomatically })
const toggleExternal = (acceptExternalPaymentsAutomatically: boolean | null) =>
  emit('update:settings', { acceptExternalPaymentsAutomatically })
</script>
