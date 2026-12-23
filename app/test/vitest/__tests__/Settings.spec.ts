import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { QBtn, QDialog, QItem, QSelect } from 'quasar'
import App from '@/App.vue'
import { i18n } from '@/boot/i18n'
import InputUpdate from '@/components/InputUpdate.vue'
import NfcTagInput from '@/components/NfcTagInput.vue'
import NfcTagScanner from '@/components/NfcTagScanner.vue'
import NfcTagsList from '@/components/NfcTagsList.vue'
import EditSettings from '@/pages/settings/EditSettings.vue'
import server, { seeds } from '@/server'
import { config } from '@/utils/config'
import { mountComponent, waitFor } from '../utils'
import { confirmAction, getButton, getExpansion, getInput, getToggle } from '../utils/controls'
import { capturePatches, pauseRequests } from '../utils/requests'

// Mirage does not type registered model associations.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const schema = server.schema as any

describe('Member settings', () => {
  let wrapper: VueWrapper
  let readPatch: ReturnType<typeof capturePatches>
  const { t } = i18n.global
  const adminSettings = (code: string) => `/groups/GRP0/admin/members/${code}/settings`
  const openAdminSection = (code: string, section: string) => wrapper.vm.$router.push(`${adminSettings(code)}/${section}`)
  const accountUrl = (id: string) => `${config.ACCOUNTING_URL}/GRP0/accounts/${id}`
  const memberUserUrl = (id: string) => `${config.SOCIAL_URL}/GRP0/member-users/${id}`
  const otherMember = () => schema.groups.findBy({ code: 'GRP0' }).members.models[1]

  const expectTooltip = async (toggle: ReturnType<typeof getToggle>, expected: string) => {
    await toggle.trigger('pointerenter')
    await waitFor(() => document.querySelector('[role="tooltip"]')?.textContent, expected)
    await toggle.trigger('pointerleave')
  }

  const updateLimit = async (label: string, value: string) => {
    const field = wrapper.findAllComponents(InputUpdate).find(field => field.text().includes(label))
    await getInput(field, label).setValue(value)
    await getButton(field, wrapper.vm.$t('update')).trigger('click')
  }

  beforeAll(async () => {
    seeds()
    schema.users.first().update({ language: 'ca' })
    wrapper = await mountComponent(App, { login: true })
    await wrapper.vm.$router.push('/home')
    await waitFor(() => !!wrapper.vm.$store.getters.myMemberUser)
  })
  beforeEach(() => { readPatch = capturePatches() })
  afterAll(() => wrapper.unmount())

  it('revalidates personal preferences and saves each change to its owner, including for an admin', async () => {
    const { myAccount, myMemberUser, myUser, isAdmin } = wrapper.vm.$store.getters
    expect(isAdmin).toBe(true)
    expect(myAccount.settings.attributes.acceptPaymentsAutomatically).toBe(true)
    expect(myMemberUser.attributes.notifications.group).toBe(true)
    // Another session changed these after login populated the cache.
    schema.accountSettings.findBy({ accountId: myAccount.id }).update({ acceptPaymentsAutomatically: false })
    schema.memberUsers.find(myMemberUser.id).update({ notifications: { myAccount: true, group: false } })
    await wrapper.vm.$router.push('/settings')
    const page = wrapper.getComponent(EditSettings)
    await waitFor(() => page.text().includes(wrapper.vm.$t('acceptPaymentsAutomatically')))
    await waitFor(() => page.find('.inline-banner').exists())
    expect(getToggle(page, wrapper.vm.$t('acceptPaymentsAutomatically')).attributes('aria-checked')).toBe('false')
    expect(getToggle(page, wrapper.vm.$t('groupNotifications')).attributes('aria-checked')).toBe('false')
    expect(page.text()).toContain(wrapper.vm.$t('nfcTags'))
    expect(page.text()).not.toContain(wrapper.vm.$t('transferMethods'))
    expect(page.text()).not.toContain(wrapper.vm.$t('creditLimit'))
    const status = getExpansion(page, wrapper.vm.$t('accountStatusAndDeletion'))
    expect(status.attributes('aria-expanded')).toBe('false')
    await status.trigger('click')
    expect(page.text()).toContain(wrapper.vm.$t('disableAccount'))
    expect(page.text()).not.toContain(wrapper.vm.$t('suspendAccount'))

    // The choice is saved explicitly even when it matches the community default.
    const note = wrapper.vm.$t('defaultIs', { value: wrapper.vm.$t('yes') })
    expect(page.text()).toContain(note)
    await getToggle(page, wrapper.vm.$t('acceptPaymentsAutomatically')).trigger('click')
    expect(page.text()).not.toContain(note)
    expect((await readPatch(`${accountUrl(myAccount.id)}/settings`)).attributes)
      .toEqual({ acceptPaymentsAutomatically: true })

    await getButton(page, wrapper.vm.$t('weekly')).trigger('click')
    expect((await readPatch(memberUserUrl(myMemberUser.id))).attributes).toEqual({ emails: { group: 'weekly' } })

    const language = page.getComponent(QSelect)
    expect(language.props('modelValue')).toBe('ca')
    await language.setValue('es')
    expect((await readPatch(`${config.SOCIAL_URL}/users/${myUser.id}`)).attributes).toEqual({ language: 'es' })
    await waitFor(() => wrapper.vm.$i18n.locale, 'es')
  })

  it('adds, renames without a second scan and deletes NFC tags, keeping the others', async () => {
    const { id } = wrapper.vm.$store.getters.myAccount
    const url = `${accountUrl(id)}/settings`
    schema.accountSettings.findBy({ accountId: id }).update({
      tags: [{ id: 'card', name: 'Card', updated: new Date().toJSON(), __value__: '13:57:9b:df' }]
    })
    // Leave the page so it loads the existing tag.
    await wrapper.vm.$router.push('/home')
    await wrapper.vm.$router.push('/settings')
    await waitFor(() => wrapper.findComponent(NfcTagsList).exists())
    const list = wrapper.getComponent(NfcTagsList)
    await waitFor(() => list.text().includes('Card'))
    const tagItem = (name: string) => list.findAllComponents(QItem).find(item => item.text().includes(name))
    const editor = () => list.findAllComponents(QDialog).find(dialog => dialog.props('modelValue'))
    const addTag = getButton(list, wrapper.vm.$t('addTag'))
    await addTag.trigger('click')
    await getInput(editor(), wrapper.vm.$t('name')).setValue('Wallet')
    await editor().getComponent(NfcTagInput).get('input').trigger('click')
    editor().getComponent(NfcTagScanner).vm.$emit('detected', '24:68:ac:ef')
    await waitFor(() => editor().getComponent(NfcTagInput).props('modelValue'), '24:68:ac:ef')
    const resume = pauseRequests('/settings')
    await getButton(editor(), wrapper.vm.$t('save')).trigger('click')
    expect(addTag.props('disable')).toBe(true)
    resume()
    expect((await readPatch(url)).attributes).toEqual({
      tags: [{ id: 'card', name: 'Card' }, { name: 'Wallet', value: '24:68:ac:ef' }]
    })
    await waitFor(() => list.text().includes('Wallet'))
    const walletId = list.props('modelValue').find(tag => tag.name === 'Wallet').id
    expect(walletId).toBeTruthy()

    await waitFor(() => addTag.props('disable'), false)
    await tagItem('Wallet').findAllComponents(QBtn).find(button => button.props('icon') === 'edit').trigger('click')
    await getInput(editor(), wrapper.vm.$t('name')).setValue('Keyring')
    await getButton(editor(), wrapper.vm.$t('save')).trigger('click')
    expect((await readPatch(url)).attributes).toEqual({
      tags: [{ id: 'card', name: 'Card' }, { id: walletId, name: 'Keyring' }]
    })

    await waitFor(() => addTag.props('disable'), false)
    await confirmAction(tagItem('Card'), wrapper.vm.$t('delete'))
    expect((await readPatch(url)).attributes).toEqual({ tags: [{ id: walletId, name: 'Keyring' }] })
    await waitFor(() => list.text().includes('Card'), false)
    await wrapper.vm.$router.push('/home')
    await wrapper.vm.$router.push('/settings')
    await waitFor(() => wrapper.getComponent(EditSettings).text().includes('Keyring'))
    expect(wrapper.getComponent(NfcTagsList).text()).not.toContain('Card')
  })

  it('distinguishes an explicit permission from an inherited one when both are on', async () => {
    await openAdminSection(otherMember().code, 'permissions')
    await waitFor(() => wrapper.text().includes(t('transferMethods')))

    const inherited = getToggle(wrapper, t('allowPayments'))
    const explicit = getToggle(wrapper, t('allowTagPayments'))
    expect(inherited.attributes('aria-checked')).toBe('true')
    expect(explicit.attributes('aria-checked')).toBe('true')
    expect(inherited.attributes('aria-label')).toBe(t('communityDefault', { value: t('allowPayments') }))
    expect(explicit.attributes('aria-label')).toBe(t('setForAccount', { value: t('allowTagPayments') }))
    await expectTooltip(inherited, t('communityDefault', { value: t('yes') }))
    await expectTooltip(explicit, t('setForAccount', { value: t('yes') }))
  })

  it('keeps queued admin changes with the original member across navigation', async () => {
    const member = otherMember()
    const account = member.account
    const path = adminSettings(member.code)
    await wrapper.vm.$router.push(path)
    expect(wrapper.findAll('.q-page nav a').map(link => link.attributes('href')))
      .toEqual(['permissions', 'account-rules', 'notifications', 'status'].map(section => `${path}/${section}`))
    await wrapper.get(`.q-page nav a[href="${path}/permissions"]`).trigger('click')
    await waitFor(() => wrapper.text().includes(wrapper.vm.$t('transferMethods')))
    expect(wrapper.get('.q-page').text()).toContain(account.code)

    const resume = pauseRequests(`/accounts/${account.id}/settings`)
    await getToggle(wrapper, wrapper.vm.$t('allowTagPayments')).trigger('click')
    await wrapper.vm.$router.push(`${path}/account-rules`)
    expect(wrapper.text()).toContain(wrapper.vm.$t('savingChanges'))
    expect(wrapper.text()).not.toContain(wrapper.vm.$t('nfcTags'))
    await getToggle(wrapper, wrapper.vm.$t('hideBalance')).trigger('click')
    await updateLimit(wrapper.vm.$t('creditLimit'), '25')
    const myCode = wrapper.vm.$store.getters.myMember.attributes.code
    await openAdminSection(myCode, 'account-rules')
    resume()

    await waitFor(() => schema.accounts.find(account.id).creditLimit, 250000)
    expect(account.settings.attrs).toMatchObject({ allowTagPayments: false, hideBalance: true })
    expect(wrapper.vm.$store.getters.myAccount.settings.attributes.hideBalance).toBeUndefined()
  })

  it('overrides a rule, restores its default when choosing the same value and clears the maximum balance', async () => {
    const { myMember, myAccount } = wrapper.vm.$store.getters
    const url = accountUrl(myAccount.id)
    await openAdminSection(myMember.attributes.code, 'account-rules')
    await waitFor(() => wrapper.findComponent(InputUpdate).exists())
    const label = t('enableAcceptPaymentsAfter2w')
    const automatic = getToggle(wrapper, label)
    const note = t('defaultIs', { value: t('yes') })
    await waitFor(() => automatic.attributes('aria-checked'), 'true')
    await automatic.trigger('click')
    expect((await readPatch(`${url}/settings`)).attributes).toEqual({ acceptPaymentsAfter: 0 })
    expect(automatic.attributes('aria-checked')).toBe('false')
    expect(automatic.attributes('aria-label')).toBe(t('setForAccount', { value: label }))
    await expectTooltip(automatic, t('setForAccount', { value: t('no') }))
    expect(wrapper.text()).toContain(note)
    await automatic.trigger('click')
    expect((await readPatch(`${url}/settings`)).attributes).toEqual({ acceptPaymentsAfter: null })
    expect(automatic.attributes('aria-checked')).toBe('true')
    expect(automatic.attributes('aria-label')).toBe(t('communityDefault', { value: label }))
    expect(wrapper.text()).not.toContain(note)
    await expectTooltip(getToggle(wrapper, t('hideBalance')), t('communityDefault', { value: t('no') }))

    await updateLimit(t('maximumBalance'), '0')
    expect((await readPatch(url)).attributes).toEqual({ maximumBalance: false })
    await waitFor(() => wrapper.vm.$store.getters.myAccount.attributes.maximumBalance, false)
  })

  it('identifies the linked recipient and updates only that person’s notifications', async () => {
    const member = otherMember()
    const other = member.memberUsers.models[0]
    // Created last but sorted first, so only the requested order selects it.
    const recipient = schema.memberUsers.create({
      id: '00000000-0000-4000-8000-000000000000',
      member, user: server.create('user'),
      notifications: { myAccount: true, group: true }, emails: { myAccount: true, group: 'monthly' }
    })
    // Cache both links so the last cached user differs from the first sorted result.
    await wrapper.vm.$store.dispatch('member-users/loadList', {
      group: 'GRP0', filter: { member: member.id }, sort: 'id', include: 'user'
    })
    await openAdminSection(member.code, 'notifications')
    await waitFor(() => wrapper.get('.q-page').text().includes(recipient.user.email))
    expect(wrapper.findComponent(QSelect).exists()).toBe(false)
    expect(wrapper.find('.q-page .inline-banner').exists()).toBe(false)

    const url = memberUserUrl(recipient.id)
    const path = new URL(url).pathname
    const resumeFirst = pauseRequests(path)
    const myAccount = getToggle(wrapper, wrapper.vm.$t('myAccountNotifications'))
    const group = getToggle(wrapper, wrapper.vm.$t('groupNotifications'))
    await myAccount.trigger('click')
    await group.trigger('click')
    // Let the first save finish while the second is still pending.
    resumeFirst()
    const resumeSecond = pauseRequests(path)
    expect((await readPatch(url)).attributes).toEqual({ notifications: { myAccount: false } })
    await waitFor(() =>
      wrapper.vm.$store.getters['member-users/one'](recipient.id).attributes.notifications.myAccount, false)
    await flushPromises()
    expect(myAccount.attributes('aria-checked')).toBe('false')
    expect(group.attributes('aria-checked')).toBe('false')
    resumeSecond()
    expect((await readPatch(url)).attributes).toEqual({ notifications: { group: false } })
    expect(schema.memberUsers.find(other.id).notifications).toEqual({ myAccount: true, group: true })
  })
})
