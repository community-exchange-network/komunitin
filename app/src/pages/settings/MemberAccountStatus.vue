<template>
  <section v-if="member" class="q-gutter-y-lg">
    <h1 v-if="admin" class="text-title-medium q-mb-none">{{ $t('accountStatus') }}</h1>
    <member-status-field :member="member" :admin="admin" />
    <div>
      <div class="text-label-medium-uppercase text-on-surface-medium">{{ $t('deleteAccount') }}</div>
      <div class="text-body-medium text-on-surface-medium q-mb-sm">{{ $t('deleteAccountText') }}</div>
      <div class="row justify-end">
        <delete-member-btn
          :member="member"
          :admin="admin"
          :after-delete="admin ? returnToAccounts : undefined"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import MemberStatusField from './MemberStatusField.vue'
import DeleteMemberBtn from './DeleteMemberBtn.vue'
import type { MemberSettingsContext } from '@/composables/useMemberSettings'

const { settingsContext } = defineProps<{ settingsContext: MemberSettingsContext }>()
const { member, admin } = settingsContext
const router = useRouter()
const returnToAccounts = async () => {
  await router.replace({ name: 'ManageAccounts' })
}
</script>
