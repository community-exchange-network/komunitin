<template>
  <div v-if="settings?.allowTagPayments ?? defaults?.allowTagPayments">
    <div class="text-label-medium-uppercase text-on-surface-medium q-mb-sm">{{ $t('nfcTags') }}</div>
    <div class="text-body-medium text-on-surface-medium q-mb-sm">{{ $t('nfcTagsText') }}</div>
    <nfc-tags-list
      :model-value="account.settings.attributes.tags ?? []"
      :disable="saving"
      @update:model-value="updateTags"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import NfcTagsList from '@/components/NfcTagsList.vue'
import type { MemberSettingsContext } from '@/composables/useMemberSettings'
import type { AccountTag } from '@/store/model'

const { settingsContext } = defineProps<{ settingsContext: MemberSettingsContext }>()
const { account, settings, defaults, saveSettings } = settingsContext
const saving = ref(false)
// New tags receive their IDs from Accounting before the next list edit.
const updateTags = async (tags: AccountTag[]) => {
  saving.value = true
  try {
    await saveSettings({ tags: tags.map(({ id, name, value }) => value ? { name, value } : { id, name }) })
  } finally {
    saving.value = false
  }
}
</script>
