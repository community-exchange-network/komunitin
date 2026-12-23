<template>
  <sectioned-settings
    :title="t('settings')"
    :index-path="indexPath"
    :back="`/groups/${code}/admin/accounts`"
    :items="items"
    :settings-context="settingsContext"
  >
    <template #header>
      <member-header v-if="member" :member="member" :clickable="false" />
      <q-separator />
    </template>
  </sectioned-settings>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import SectionedSettings from '@/layouts/SectionedSettings.vue'
import MemberHeader from '@/components/MemberHeader.vue'
import { useMemberSettingsContext } from '@/composables/useMemberSettings'

const props = defineProps<{ code: string, memberCode: string }>()
const router = useRouter()
const indexPath = computed(() => router.resolve({ name: 'AdminEditSettings', params: props }).path)
const settingsContext = useMemberSettingsContext(props)
const { member } = settingsContext
const { t } = useI18n()
const items = computed(() => [
  { id: 'permissions', label: t('accountPermissions'), icon: 'key' },
  { id: 'account-rules', label: t('accountPreferences'), icon: 'tune' },
  { id: 'notifications', label: t('notificationsAndEmail'), icon: 'notifications' },
  { id: 'status', label: t('accountStatus'), icon: 'power_settings_new' }
])
</script>
