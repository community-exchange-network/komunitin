<template>
  <div class="q-gutter-y-md">
    <div class="text-body-medium text-on-surface-medium">
      {{ text }}
    </div>
    <div>
      <q-field
        :model-value="currentStatus"
        :label="t('accountStatus')"
        standout
        class="input-standout-light"
        readonly
      >
        <member-status-chip :status="currentStatus" />
      </q-field>
    </div>
    <div class="row justify-end q-gutter-md q-mt-none">
      <confirm-btn
        v-if="canEnable"
        :label="t('enableAccount')"
        :color="active.color.value"
        :icon="active.icon.value"
        outline
        :loading="pendingStatus === 'active'"
        :disable="!!pendingStatus"
        @confirm="setMemberStatus('active')"
      >
        {{ t('enableAccountConfirmText') }}
      </confirm-btn>
      <confirm-btn
        v-if="currentStatus === 'active'"
        :label="t('disableAccount')"
        :color="disabled.color.value"
        :icon="disabled.icon.value"
        outline
        :loading="pendingStatus === 'disabled'"
        :disable="!!pendingStatus"
        @confirm="setMemberStatus('disabled')"
      >
        {{ t('disableAccountConfirmText') }}
      </confirm-btn>
      <confirm-btn
        v-if="admin && currentStatus === 'active'"
        :label="t('suspendAccount')"
        :color="suspended.color.value"
        :icon="suspended.icon.value"
        outline
        :loading="pendingStatus === 'suspended'"
        :disable="!!pendingStatus"
        @confirm="setMemberStatus('suspended')"
      >
        {{ t('suspendAccountConfirmText') }}
      </confirm-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useStore } from 'vuex'
import { useQuasar } from 'quasar'
import ConfirmBtn from '@/components/ConfirmBtn.vue'
import MemberStatusChip from '@/components/MemberStatusChip.vue'
import { useAccountStatus } from '@/composables/accountStatus'
import type { EditableMember } from '@/composables/editableMember'

const props = defineProps<{
  member: EditableMember
  admin: boolean
}>()

const store = useStore()
const q = useQuasar()
const { t } = useI18n()
const currentStatus = computed(() => props.member.attributes.status)
const { text } = useAccountStatus(currentStatus)
const active = useAccountStatus('active')
const disabled = useAccountStatus('disabled')
const suspended = useAccountStatus('suspended')
const canEnable = computed(() =>
  currentStatus.value === 'disabled' || (props.admin && currentStatus.value === 'suspended')
)

type TargetStatus = 'active' | 'disabled' | 'suspended'
const pendingStatus = ref<TargetStatus>()

// Social updates the linked account status, so only refresh it in Accounting.
const setMemberStatus = async (status: TargetStatus) => {
  const { member } = props
  const group = member.group.attributes.code
  const accountId = member.relationships.account.data?.id
  try {
    pendingStatus.value = status
    await store.dispatch('members/update', {
      id: member.id,
      group,
      resource: { type: 'members', attributes: { status } }
    })
    if (accountId) {
      await store.dispatch('accounts/load', { id: accountId, group })
    }
    q.notify({ message: t('accountStatusUpdated'), color: 'positive' })
  } finally {
    pendingStatus.value = undefined
  }
}
</script>
