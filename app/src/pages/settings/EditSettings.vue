<template>
  <page-header
    :title="$t('settings')"
    balance
    :back="member && `/groups/${member.group.attributes.code}/members/${member.attributes.code}`"
  />
  <q-page-container class="row justify-center">
    <q-page padding class="q-py-lg q-px-md col-12 col-sm-8">
      <div class="q-pa-md bg-surface shadow-2 rounded-borders">
        <div class="q-gutter-y-lg">
          <div>
            <div class="text-label-medium-uppercase text-on-surface-medium q-mb-sm">{{ $t('app') }}</div>
            <q-select
              :model-value="locale"
              :options="languages"
              :label="$t('language')"
              standout
              emit-value
              map-options
              class="input-standout-light"
              @update:model-value="saveLanguage"
            />
          </div>
          <member-communications :settings-context="settingsContext" />
          <div v-if="settings" class="q-gutter-y-md">
            <transfer-preferences-fields
              :settings="settings"
              :defaults="defaults"
              personal
              @update:settings="saveSettings"
            />
            <member-nfc-tags :settings-context="settingsContext" />
          </div>
          <q-expansion-item v-if="member" :label="$t('accountStatusAndDeletion')" header-class="q-px-none">
            <member-account-status :settings-context="settingsContext" />
          </q-expansion-item>
          <save-changes :state="changes" class="q-py-md" />
        </div>
      </div>
    </q-page>
  </q-page-container>
</template>

<script setup lang="ts">
import { useStore } from 'vuex'
import PageHeader from '@/layouts/PageHeader.vue'
import SaveChanges from '@/components/SaveChanges.vue'
import langs, { type LangName } from '@/i18n'
import type { User } from '@/store/model'
import { useLocale } from '@/boot/i18n'
import { useMemberSettingsContext } from '@/composables/useMemberSettings'
import { useResource } from '@/composables/useResources'
import MemberCommunications from './MemberCommunications.vue'
import MemberAccountStatus from './MemberAccountStatus.vue'
import TransferPreferencesFields from './account/TransferPreferencesFields.vue'
import MemberNfcTags from './account/MemberNfcTags.vue'

const settingsContext = useMemberSettingsContext()
const { member, settings, defaults, changes, saveSettings } = settingsContext

const store = useStore()
// The i18n boot keeps the locale in sync with the user's language.
const locale = useLocale()
const { update: updateUser } = useResource<User>('users', { group: '' }, { immediate: false })
const languages = Object.entries(langs).map(([value, { label }]) => ({ value, label }))
const saveLanguage = (language: LangName) => {
  const { id } = store.getters.myUser
  locale.value = language
  return changes.save(() => updateUser({ type: 'users', id, attributes: { language } }))
}
</script>
