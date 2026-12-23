<template>
  <section class="q-gutter-y-lg">
    <h1 class="text-title-medium q-mb-none">{{ $t('accountPermissions') }}</h1>
    <account-permissions-fields
      v-if="settings"
      :settings="settings"
      :defaults="defaults"
      @update:settings="saveSettings"
    />
    <div v-else>{{ $t('noAccountsFound') }}</div>
  </section>
</template>

<script setup lang="ts">
import AccountPermissionsFields from '@/pages/settings/account/AccountPermissionsFields.vue'
import type { MemberSettingsContext } from '@/composables/useMemberSettings'

const { settingsContext } = defineProps<{ settingsContext: MemberSettingsContext }>()
const { settings, defaults, saveSettings } = settingsContext
</script>
