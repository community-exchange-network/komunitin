<template>
  <sectioned-settings
    :title="t('groupSettings')"
    :index-path="`/groups/${code}/admin/settings`"
    :items="items"
    :settings-context="settingsContext"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import SectionedSettings from '@/layouts/SectionedSettings.vue'
import { useCommunitySettingsContext } from '@/composables/useCommunitySettings'
import { getTopupSettingsNav } from '@/features/topup/routes'

const props = defineProps<{ code: string }>()
const settingsContext = useCommunitySettingsContext(() => props.code)
const { t } = useI18n()
const items = computed(() => [
  { id: 'signup', label: t('signupSettings'), icon: 'person_add' },
  { id: 'marketplace', label: t('marketplace'), icon: 'storefront' },
  { id: 'emails', label: t('emails'), icon: 'mail' },
  { id: 'external-transfers', label: t('externalPayments'), icon: 'public' },
  { id: 'permissions', label: t('accountPermissions'), icon: 'key' },
  { id: 'account-rules', label: t('accountPreferences'), icon: 'tune' },
  ...getTopupSettingsNav(t),
  { id: 'status', label: t('groupStatus'), icon: 'power_settings_new' }
])
</script>
