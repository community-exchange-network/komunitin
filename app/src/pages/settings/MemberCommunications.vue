<template>
  <section class="q-gutter-y-lg">
    <div v-if="admin">
      <h1 class="text-title-medium q-ma-none">{{ $t('notificationsAndEmail') }}</h1>
      <div class="text-on-surface-medium">{{ memberUser?.user?.attributes.email }}</div>
    </div>
    <template v-if="preferences">
      <div>
        <div class="text-label-medium-uppercase text-on-surface-medium">{{ $t('notifications') }}</div>
        <div class="text-body-medium text-on-surface-medium q-mb-sm">{{ $t('notificationsSettingsText') }}</div>
        <notifications-banner
          v-if="!admin"
          ref="banner"
          :dismissable="false"
          class="q-my-md inline-banner"
          rounded
        />
        <q-list>
          <toggle-item
            v-model="preferences.notifications.myAccount"
            :label="$t('myAccountNotifications')"
            :hint="$t('myAccountNotificationsHint')"
            :disable="banner?.show"
            @update:model-value="savePreference('notifications', 'myAccount')"
          />
          <toggle-item
            v-model="preferences.notifications.group"
            :label="$t('groupNotifications')"
            :hint="$t('groupNotificationsHint')"
            :disable="banner?.show"
            @update:model-value="savePreference('notifications', 'group')"
          />
        </q-list>
      </div>
      <div>
        <div class="text-label-medium-uppercase text-on-surface-medium">{{ $t('emails') }}</div>
        <div class="text-body-medium text-on-surface-medium q-mb-sm">{{ $t('emailsSettingsText') }}</div>
        <q-list>
          <toggle-item
            v-model="preferences.emails.myAccount"
            :label="$t('myAccountEmails')"
            :hint="$t('myAccountEmailsHint')"
            @update:model-value="savePreference('emails', 'myAccount')"
          />
          <toggle-btn-item
            v-model="preferences.emails.group"
            :label="$t('groupEmails')"
            :caption="$t('groupEmailsHint')"
            :options="[
              { label: $t('weekly'), value: 'weekly' },
              { label: $t('monthly'), value: 'monthly' },
              { label: $t('never'), value: 'never', off: true }
            ]"
            @update:model-value="savePreference('emails', 'group')"
          />
        </q-list>
      </div>
    </template>
    <div v-else-if="admin && memberUserLoaded" class="text-on-surface-medium">{{ $t('noLinkedUser') }}</div>
    <q-spinner v-else-if="!memberUserLoaded" color="icon" />
  </section>
</template>

<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'
import ToggleItem from '@/components/ToggleItem.vue'
import ToggleBtnItem from '@/components/ToggleBtnItem.vue'
import NotificationsBanner from '@/components/NotificationsBanner.vue'
import type { MemberSettingsContext } from '@/composables/useMemberSettings'
import type { MemberUser } from '@/store/model'

const { settingsContext } = defineProps<{ settingsContext: MemberSettingsContext }>()
const { admin, memberUser, memberUserLoaded, saveMemberUser } = settingsContext
const banner = useTemplateRef('banner')

// Keep in-flight changes visible when an earlier save updates the store.
const preferences = ref<MemberUser['attributes']>()
watch(() => memberUser.value?.id, () => {
  const attributes = memberUser.value?.attributes
  preferences.value = attributes && {
    notifications: { ...attributes.notifications },
    emails: { ...attributes.emails }
  }
}, { immediate: true })

const savePreference = (channel: keyof MemberUser['attributes'], key: 'myAccount' | 'group') =>
  saveMemberUser({ [channel]: { [key]: preferences.value[channel][key] } })
</script>

<style scoped lang="scss">
.inline-banner {
  border: solid 1px $separator-color;
}
</style>
