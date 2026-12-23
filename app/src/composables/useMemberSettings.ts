import { computed, ref, watch } from 'vue'
import type { DeepPartial } from 'quasar'
import type { AccountSettings, MemberUser } from '@/store/model'
import { useEditableMember, useEditableMemberUser } from './editableMember'
import { currencySettingsToAccountSettingsAttributes, type AccountWithSettingsAndCurrencySettings } from './accountSettings'
import { useResource } from './useResources'
import { useSaveChanges } from './useSaveChanges'

type AdminTarget = { code: string, memberCode: string }

/**
 * Share one save queue across sections. Personal settings always use the self-service flow.
 * The page is rebuilt when the member changes, so the target is fixed for the context's lifetime.
 */
export const useMemberSettingsContext = (target?: AdminTarget) => {
  const changes = useSaveChanges()
  const { save } = changes
  const { resource, loaded: memberLoaded, isSelf } = useEditableMember(
    () => target?.code,
    () => target?.memberCode
  )
  const member = computed(() => memberLoaded.value ? resource.value : undefined)
  const { resource: memberUser, loaded: memberUserLoaded } = useEditableMemberUser(member, isSelf)

  const group = computed(() => member.value?.group.attributes.code ?? '')
  const accountId = computed(() => member.value?.relationships.account.data?.id ?? null)
  const accountOptions = () => ({
    group: group.value,
    id: accountId.value,
    include: 'settings,currency,currency.settings'
  })
  const { resource: account, loaded: accountLoaded, update: updateAccount } =
    useResource<AccountWithSettingsAndCurrencySettings>('accounts', accountOptions)
  const loaded = computed(() => memberLoaded.value && (!accountId.value || accountLoaded.value))
  const defaults = computed(() => {
    const currencySettings = account.value?.currency?.settings
    return currencySettings && currencySettingsToAccountSettingsAttributes(currencySettings.attributes)
  })

  // These resources are already loaded with the account or the member-user lookup.
  const settingsOptions = () => ({ group: group.value })
  const updateOnly = { immediate: false, watch: false }
  const { update: updateSettings } = useResource<AccountSettings>('account-settings', settingsOptions, updateOnly)
  const { update: updateMemberUser } = useResource<MemberUser>('member-users', settingsOptions, updateOnly)

  // Start from the revalidated account so PATCH responses can't overwrite newer edits.
  const settings = ref<AccountSettings['attributes']>()
  watch(accountLoaded, ready => {
    settings.value = ready ? { ...account.value.settings.attributes } : undefined
  }, { immediate: true })

  const saveSettings = (attributes: Partial<AccountSettings['attributes']>) => {
    const { id } = account.value
    Object.assign(settings.value, attributes)
    return save(() => updateSettings({ type: 'account-settings', id, attributes }))
  }

  const saveMemberUser = (attributes: DeepPartial<MemberUser['attributes']>) => {
    const { id } = memberUser.value
    return save(() => updateMemberUser({ type: 'member-users', id, attributes }))
  }

  const saveLimit = (key: 'creditLimit' | 'maximumBalance', value: number) => {
    const { id, attributes } = account.value
    const limit = key === 'maximumBalance' && value === 0 ? false : value
    if (limit !== attributes[key]) {
      return save(() => updateAccount({ type: 'accounts', id, attributes: { [key]: limit } }))
    }
  }

  return {
    admin: !!target,
    member, memberUser, memberUserLoaded, account, settings, defaults, loaded, changes,
    saveSettings, saveMemberUser, saveLimit
  }
}

export type MemberSettingsContext = ReturnType<typeof useMemberSettingsContext>
