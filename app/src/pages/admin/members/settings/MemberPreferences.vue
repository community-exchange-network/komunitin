<template>
  <section class="q-gutter-y-lg">
    <h1 class="text-title-medium q-ma-none">{{ $t('accountPreferences') }}</h1>
    <template v-if="settings && account">
      <account-preferences-fields
        :settings="settings"
        :defaults="defaults"
        :currency="account.currency"
        @update:settings="saveSettings"
      >
        <template #limits>
          <input-update
            v-for="limit in limits"
            :key="limit.key"
            :model-value="account.attributes[limit.key] || 0"
            :loading="saving[limit.key]"
            @update:model-value="updateLimit(limit.key, $event as number)"
          >
            <template #default="{ modelValue, updateModelValue }">
              <amount-input
                :model-value="modelValue as number"
                :currency="account.currency"
                :label="limit.label"
                :hint="limit.hint"
                hide-bottom-space
                standout
                class="input-standout-light"
                @update:model-value="updateModelValue"
              />
            </template>
          </input-update>
        </template>
      </account-preferences-fields>
      <member-nfc-tags :settings-context="settingsContext" />
    </template>
    <div v-else>{{ $t('noAccountsFound') }}</div>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import InputUpdate from '@/components/InputUpdate.vue'
import AmountInput from '@/components/AmountInput.vue'
import AccountPreferencesFields from '@/pages/settings/account/AccountPreferencesFields.vue'
import MemberNfcTags from '@/pages/settings/account/MemberNfcTags.vue'
import type { MemberSettingsContext } from '@/composables/useMemberSettings'

const { settingsContext } = defineProps<{ settingsContext: MemberSettingsContext }>()
const { account, settings, defaults, saveLimit, saveSettings } = settingsContext
const { t } = useI18n()
const limits = computed(() => [
  { key: 'creditLimit', label: t('creditLimit'), hint: t('creditLimitHint') },
  { key: 'maximumBalance', label: t('maximumBalance'), hint: t('maximumBalanceHint') }
] as const)
const saving = reactive({ creditLimit: false, maximumBalance: false })
const updateLimit = async (key: keyof typeof saving, value: number) => {
  try {
    saving[key] = true
    await saveLimit(key, value)
  } finally {
    saving[key] = false
  }
}
</script>
