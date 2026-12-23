<template>
  <delete-btn
    v-model="confirmDialog"
    outline
    icon="delete"
    :round="false"
    :flat="false"
    :label="$t('deleteAccount')"
    :disable="!canDelete"
    @confirm="deleteMember"
  >
    <div class="q-gutter-y-md">
      <member-header
        style="margin-left: -16px;"
        :member="member"
        :clickable="false"
      />
      <div>{{ $t('deleteAccountConfirmation') }}</div>
      <div v-if="account?.currency" class="text-weight-medium">
        {{ $t('balance') }} {{ formatCurrency(displayedBalance, account.currency) }}
      </div>
      <select-account
        v-if="displayedBalance !== 0"
        v-model="recipientAccount"
        :payer="false"
        :code="groupCode"
        :label="$t('moveBalanceTo')"
        :hint="$t('moveBalanceToHint')"
        :account-disabled="(candidate: Account) => candidate.id === accountId"
        :rules="[() => !!recipientAccount || $t('fieldRequired')]"
        standout
        class="input-standout-light"
      />
      <div v-if="!admin">{{ $t('deleteAccountEmailText') }}</div>
    </div>
  </delete-btn>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useStore } from 'vuex'
import { useQuasar } from 'quasar'
import { useI18n } from 'vue-i18n'
import DeleteBtn from '@/components/DeleteBtn.vue'
import SelectAccount from '@/components/SelectAccount.vue'
import MemberHeader from '@/components/MemberHeader.vue'
import { useApiFetch } from '@/composables/useApiFetch'
import formatCurrency from '@/plugins/FormatCurrency'
import { transferAccountRelationships } from '@/composables/fullAccount'
import type { EditableMember } from '@/composables/editableMember'
import type { Account, Currency } from '@/store/model'
import { config } from '@/utils/config'

const props = defineProps<{
  member: EditableMember & { account?: Account & { currency: Currency } }
  admin: boolean
  // Not using an event because deletion can unmount this button before it can emit.
  afterDelete?: () => Promise<void>
}>()

const store = useStore()
const quasar = useQuasar()
const { t } = useI18n()
const apiFetch = useApiFetch()
const isOwn = computed(() => props.member.id === store.getters.myMember?.id)
const recipientAccount = ref<Account>()
const confirmDialog = ref(false)

const accountId = computed(() => props.member.relationships.account?.data?.id ?? null)
const groupCode = computed(() => props.member.group.attributes.code)
const account = computed(() => props.member.account)
const balance = computed(() => account.value?.attributes.balance ?? 0)
const displayedBalance = ref(0)
watch(confirmDialog, open => {
  if (open) displayedBalance.value = balance.value
})

const canDelete = computed(() => {
  const accountReady = accountId.value === null || !!account.value
  return accountReady && (props.admin || (isOwn.value && balance.value >= 0))
})

const loadAccount = () => store.dispatch('accounts/load', {
  id: accountId.value,
  group: groupCode.value,
  include: 'currency'
})

const settleBalance = async () => {
  // Settle the current balance, which may have changed since the dialog opened.
  if (accountId.value) await loadAccount()
  if (balance.value !== displayedBalance.value || !canDelete.value) return false
  if (balance.value !== 0 && recipientAccount.value) {
    const { currency } = account.value
    const payer = balance.value > 0 ? account.value : recipientAccount.value
    const payee = balance.value > 0 ? recipientAccount.value : account.value
    await store.dispatch('transfers/create', {
      group: currency.attributes.code,
      resource: {
        type: 'transfers',
        attributes: {
          amount: Math.abs(balance.value),
          state: 'committed',
          meta: { description: t('setZeroBalance') }
        },
        relationships: transferAccountRelationships(payer, payee, currency)
      }
    })
    await loadAccount()
  }
  return balance.value === 0
}

const deleteMember = async () => {
  try {
    quasar.loading.show()
    const { member, afterDelete } = props
    if (!await settleBalance()) {
      // A changed balance or missing recipient needs another confirmation.
      confirmDialog.value = true
    } else if (props.admin) {
      const deletingSelf = isOwn.value
      await store.dispatch('members/delete', { group: groupCode.value, id: member.id })
      if (deletingSelf) await store.dispatch('logout')
      await afterDelete?.()
    } else {
      const group = encodeURIComponent(groupCode.value)
      await apiFetch(`${config.SOCIAL_URL}/${group}/members/${member.id}/request-deletion`, { method: 'POST' })
      quasar.notify({ message: t('resetLinkSent'), color: 'positive', icon: 'mail' })
    }
  } finally {
    quasar.loading.hide()
  }
}
</script>
