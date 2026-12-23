import type { VueWrapper } from '@vue/test-utils'
import { Notify, QBtn, QDialog, QInput } from 'quasar'
import store from '@/store'
import ToggleItem from '@/components/ToggleItem.vue'
import App from '@/App.vue'
import InputUpdate from '@/components/InputUpdate.vue'
import SaveChanges from '@/components/SaveChanges.vue'
import CategoriesField from '@/pages/admin/settings/CategoriesField.vue'
import GroupStatusField from '@/pages/admin/settings/GroupStatusField.vue'
import IconPicker from '@/pages/admin/settings/IconPicker.vue'
import TrustlinesField from '@/pages/admin/settings/TrustlinesField.vue'
import { seeds } from '@/server'
import { config } from '@/utils/config'
import { mountComponent, waitFor } from '../utils'
import { confirmAction, getButton, getInput, getToggle } from '../utils/controls'
import { capturePatches, failPatches, pauseRequests } from '../utils/requests'

describe('Community settings', () => {
  let wrapper: VueWrapper
  let readPatch: ReturnType<typeof capturePatches>
  const settingsPath = '/groups/GRP0/admin/settings'
  const social = `${config.SOCIAL_URL}/GRP0`
  const accounting = `${config.ACCOUNTING_URL}/GRP0`
  const terms = 'Community exchange agreements'
  const originalWidth = window.innerWidth

  const openSection = async (section: string) => {
    await wrapper.vm.$router.push(settingsPath)
    const link = wrapper.get(`.q-page nav a[href$="/${section}"]`)
    const title = link.get('.q-item__section--main').text()
    await link.trigger('click')
    await waitFor(() => wrapper.vm.$route.path, `${settingsPath}/${section}`)
    await waitFor(() => wrapper.element.querySelector('.q-page h1, .q-page .text-title-medium')?.textContent?.trim(), title)
  }

  beforeAll(async () => {
    seeds()
    window.innerWidth = 600
    wrapper = await mountComponent(App, { login: true })
    window.dispatchEvent(new Event('resize'))
    await waitFor(() => wrapper.vm.$q.screen.lt.md, true)
  })

  beforeEach(() => { readPatch = capturePatches() })
  afterAll(() => {
    wrapper.unmount()
    window.innerWidth = originalWidth
    window.dispatchEvent(new Event('resize'))
  })

  const expectPatch = async (url: string | RegExp, attributes: Record<string, unknown>) => {
    expect(await readPatch(url)).toEqual({ id: expect.any(String), type: expect.any(String), attributes })
  }

  it('opens the mobile index and keeps Back as history navigation for direct links', async () => {
    await wrapper.vm.$router.push(settingsPath)
    const sections = ['signup', 'marketplace', 'emails', 'external-transfers', 'permissions', 'account-rules']
    if (import.meta.env.FEAT_TOPUP === 'true') sections.push('contributions')
    sections.push('status')
    expect(wrapper.findAll('.q-page nav a').map(link => link.attributes('href')))
      .toEqual(sections.map(section => `${settingsPath}/${section}`))
    expect(wrapper.find('h1').exists()).toBe(false)

    await wrapper.vm.$router.push('/home')
    await wrapper.vm.$router.push(`${settingsPath}/emails`)
    await waitFor(() => wrapper.element.querySelector('h1')?.textContent, 'Emails')
    expect(wrapper.find('.q-page nav').exists()).toBe(false)
    await wrapper.get('button#back').trigger('click')
    await waitFor(() => wrapper.vm.$route.path, '/home')
  })

  it('saves signup counts and initial credit, and flushes pending terms when leaving', async () => {
    await openSection('signup')
    await getInput(wrapper, wrapper.vm.$t('minOffers')).setValue('2')
    await expectPatch(`${social}/settings`, { minOffers: 2 })
    await getInput(wrapper, wrapper.vm.$t('initialCredit')).setValue('25')
    await expectPatch(`${accounting}/currency/settings`, { defaultInitialCreditLimit: 250000 })

    const textarea = getInput(wrapper, wrapper.vm.$t('termsOfUse'))
    textarea.element.value = terms
    await textarea.trigger('input')
    await wrapper.get('button#back').trigger('click')
    await waitFor(() => wrapper.vm.$route.path, settingsPath)
    await expectPatch(`${social}/settings`, { terms })
    await openSection('signup')
    expect(getInput(wrapper, wrapper.vm.$t('termsOfUse')).element.value).toBe(terms)
    expect(getInput(wrapper, wrapper.vm.$t('minOffers')).element.value).toBe('2')
  })

  it('creates, edits and removes a marketplace category with a Material Symbol', async () => {
    await openSection('marketplace')
    const categories = wrapper.getComponent(CategoriesField)
    const row = (name: string) => categories.findAll('tbody tr').find(row => row.text().includes(name))
    const saveCategory = async (name: string, icon: string) => {
      const dialog = categories.findAllComponents(QDialog).find(dialog => dialog.props('modelValue'))!
      await getInput(dialog, wrapper.vm.$t('categoryName')).setValue(name)
      await waitFor(() => dialog.findComponent(IconPicker).exists(), true)
      const picker = dialog.getComponent(IconPicker)
      await picker.get('input').setValue(icon)
      await waitFor(() => picker.find(`button#${icon}`).exists(), true)
      await picker.get(`button#${icon}`).trigger('click')
      await getButton(dialog, 'Save').trigger('click')
    }
    expect(categories.findComponent(IconPicker).exists()).toBe(false)
    await getButton(categories, 'Add Category').trigger('click')
    await saveCategory('Shared tools', 'handyman')
    await waitFor(() => !!row('Shared tools'), true)

    await row('Shared tools')!.findAllComponents(QBtn).find(button => button.props('icon') === 'edit')!.trigger('click')
    await saveCategory('Garden tools', 'garden_cart')
    await expectPatch(/\/GRP0\/categories\/[^/]+$/, {
      name: 'Garden tools', icon: { type: 'material', value: 'garden_cart' }
    })
    await waitFor(() => !!row('Garden tools'), true)
    expect(row('Shared tools')).toBeUndefined()
    await confirmAction(row('Garden tools')!, 'Delete')
    await waitFor(() => !!row('Garden tools'), false)
  })

  it('saves email frequency and disables the choices when community emails are off', async () => {
    await openSection('emails')
    await getButton(wrapper, wrapper.vm.$t('weekly')).trigger('click')
    await expectPatch(`${social}/settings`, { defaultGroupEmailFrequency: 'weekly' })
    await getToggle(wrapper, wrapper.vm.$t('enableGroupEmail')).trigger('click')
    await expectPatch(`${social}/settings`, { enableGroupEmail: false })
    expect(getButton(wrapper, wrapper.vm.$t('weekly')).props('disable')).toBe(true)
    await openSection('emails')
    expect(getToggle(wrapper, wrapper.vm.$t('enableGroupEmail')).attributes('aria-checked')).toBe('false')
    expect(getButton(wrapper, wrapper.vm.$t('weekly')).attributes('aria-pressed')).toBe('true')
  })

  it('saves external-transfer switches, an explicit rate update and a trustline limit', async () => {
    await openSection('external-transfers')
    await getToggle(wrapper, wrapper.vm.$t('enableExternalPayments')).trigger('click')
    await expectPatch(`${accounting}/currency/settings`, { enableExternalPayments: false })
    const rate = wrapper.findAllComponents(InputUpdate)
      .find(field => field.getComponent(QInput).props('label') === wrapper.vm.$t('currencyValue'))!
    await rate.get('input').setValue('3/2')
    await rate.get('button').trigger('click')
    await expectPatch(`${accounting}/currency`, { rate: { n: 3, d: 2 } })

    await waitFor(() => wrapper.findComponent(TrustlinesField).exists(), true)
    const trustlines = wrapper.getComponent(TrustlinesField)
    await trustlines.findAllComponents(QBtn).find(button => button.props('icon') === 'edit')!.trigger('click')
    const dialog = trustlines.getComponent(QDialog)
    await getInput(dialog, wrapper.vm.$t('limit')).setValue('50')
    await getButton(dialog, 'Save').trigger('click')
    await expectPatch(/\/GRP0\/trustlines\/[^/]+$/, { limit: 500000 })
    await waitFor(() => wrapper.getComponent(SaveChanges).text().includes(wrapper.vm.$t('changesSaved')), true)
  })

  it('preserves a pending permission save across the index and account preferences', async () => {
    await openSection('permissions')
    expect(wrapper.text()).not.toContain(wrapper.vm.$t('privacy'))
    const resume = pauseRequests('/GRP0/currency/settings')
    await getToggle(wrapper, wrapper.vm.$t('allowPayments')).trigger('click')
    await waitFor(() => wrapper.getComponent(SaveChanges).text(), wrapper.vm.$t('savingChanges'))
    await wrapper.get('button#back').trigger('click')
    await waitFor(() => wrapper.vm.$route.path, settingsPath)
    await openSection('account-rules')
    expect(wrapper.getComponent(SaveChanges).text()).toBe(wrapper.vm.$t('savingChanges'))
    expect(wrapper.text()).not.toContain(wrapper.vm.$t('transferMethods'))
    await openSection('permissions')
    expect(getToggle(wrapper, wrapper.vm.$t('allowPayments')).attributes('aria-checked')).toBe('false')
    resume()
    await expectPatch(`${accounting}/currency/settings`, { defaultAllowPayments: false })

    await openSection('account-rules')
    await getToggle(wrapper, wrapper.vm.$t('enableAcceptPaymentsAfter2w')).trigger('click')
    await expectPatch(`${accounting}/currency/settings`, { defaultAcceptPaymentsAfter: false })
    await getToggle(wrapper, wrapper.vm.$t('hideBalance')).trigger('click')
    await expectPatch(`${accounting}/currency/settings`, { defaultHideBalance: true })
    await openSection('account-rules')
    expect(getToggle(wrapper, wrapper.vm.$t('hideBalance')).attributes('aria-checked')).toBe('true')
    expect(getToggle(wrapper, wrapper.vm.$t('enableAcceptPaymentsAfter2w')).attributes('aria-checked')).toBe('false')
  })

  it.runIf(import.meta.env.FEAT_TOPUP === 'true')('saves contribution defaults and converts deposit amounts to cents', async () => {
    await openSection('contributions')
    expect(getToggle(wrapper, wrapper.vm.$t('topupEnable')).attributes('aria-disabled')).toBe('true')
    await getToggle(wrapper, wrapper.vm.$t('topupDefaultAllowTopup')).trigger('click')
    await getInput(wrapper, wrapper.vm.$t('topupMinAmount')).setValue('2.50')
    await expectPatch(`${accounting}/currency/topup-settings`, {
      enabled: false, defaultAllowTopup: true, rate: { n: 1, d: 100 }, minAmount: 250, maxAmount: 100000
    })
    await openSection('contributions')
    expect(getInput(wrapper, wrapper.vm.$t('topupMinAmount')).element.value).toBe('2.5')
    expect(getToggle(wrapper, wrapper.vm.$t('topupDefaultAllowTopup')).attributes('aria-checked')).toBe('true')
  })

  it('disables and enables the community through confirmation dialogs', async () => {
    await openSection('status')
    const status = wrapper.getComponent(GroupStatusField)
    for (const [action, message] of [
      ['disableGroup', 'groupStatusDisabledText'],
      ['enableGroup', 'groupStatusActiveText']
    ]) {
      await confirmAction(status, wrapper.vm.$t(action))
      await waitFor(() => status.text().includes(wrapper.vm.$t(message)), true)
      await waitFor(() => status.getComponent(QBtn).props('loading'), false)
    }
  })

  it('shows signup beside the desktop index and retains saved values while switching sections', async () => {
    const width = window.innerWidth
    try {
      window.innerWidth = 1440
      window.dispatchEvent(new Event('resize'))
      await wrapper.vm.$router.push(settingsPath)
      await waitFor(() => wrapper.element.querySelector('h1')?.textContent, 'Signup')
      const index = wrapper.get('.q-page nav')
      expect(index.get('a[href$="/signup"]').classes()).toContain('bg-active')
      expect(getInput(wrapper, wrapper.vm.$t('minOffers')).element.value).toBe('2')
      await index.get('a[href$="/emails"]').trigger('click')
      await waitFor(() => wrapper.element.querySelector('h1')?.textContent, 'Emails')
      expect(index.get('a[href$="/emails"]').classes()).toContain('bg-active')
      expect(index.get('a[href$="/signup"]').classes()).not.toContain('bg-active')
      expect(getToggle(wrapper, wrapper.vm.$t('enableGroupEmail')).attributes('aria-checked')).toBe('false')
    } finally {
      window.innerWidth = width
      window.dispatchEvent(new Event('resize'))
    }
  })

  it('recovers from temporary failures but keeps a warning after a rejected save', async () => {
    await openSection('signup')
    const input = getInput(wrapper, wrapper.vm.$t('minOffers'))
    const statusBar = wrapper.getComponent(SaveChanges)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => errors.mockRestore())

    const { restore } = failPatches(`${social}/settings`)
    await input.setValue('3')
    await waitFor(() => statusBar.text().includes(wrapper.vm.$t('retryNow')))
    restore()
    await waitFor(() => statusBar.text().includes(wrapper.vm.$t('changesSaved')))
    await expectPatch(`${social}/settings`, { minOffers: 3 })

    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    vi.mocked(Notify.create).mockClear()
    const rejected = failPatches(`${social}/settings`, { status: 400, code: 'BadRequest' })
    await input.setValue('4')
    await vi.advanceTimersByTimeAsync(10000)
    expect(statusBar.text()).toContain(wrapper.vm.$t('someChangesNotSaved'))
    expect(statusBar.text()).toContain(wrapper.vm.$t('refresh'))
    expect(rejected.attempts).toHaveLength(1)
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ color: 'negative' }))
    rejected.restore()
    vi.useRealTimers()

    await input.setValue('5')
    await expectPatch(`${social}/settings`, { minOffers: 5 })
    await waitFor(() => statusBar.text().includes(wrapper.vm.$t('someChangesNotSaved')))
    const reload = vi.spyOn(window.history, 'go').mockImplementation(() => {})
    onTestFinished(() => reload.mockRestore())
    await getButton(statusBar, wrapper.vm.$t('refresh')).trigger('click')
    expect(reload).toHaveBeenCalledWith(0)
  })

  it.each(['before', 'after'])('warns when another resource is edited %s a retry is scheduled', async timing => {
    await wrapper.vm.$router.push('/home')
    await openSection('signup')
    const statusBar = wrapper.getComponent(SaveChanges)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => errors.mockRestore())
    const failed = failPatches(`${social}/settings`)
    await getInput(wrapper, wrapper.vm.$t('minOffers')).setValue('2')
    if (timing === 'after') {
      await waitFor(() => statusBar.text().includes(wrapper.vm.$t('retryNow')))
    }
    await getInput(wrapper, wrapper.vm.$t('initialCredit')).setValue('30')
    await expectPatch(`${accounting}/currency/settings`, { defaultInitialCreditLimit: 300000 })
    expect(failed.attempts).toHaveLength(1)
    await waitFor(() => statusBar.text().includes(wrapper.vm.$t('someChangesNotSaved')))
    expect(statusBar.text()).toContain(wrapper.vm.$t('refresh'))
  })

  it('shows account controls for opt-in rules and hides community-disabled rules', async () => {
    await openSection('account-rules')
    const memberRules = `/groups/GRP0/admin/members/${store.getters.myMember.attributes.code}/settings/account-rules`
    const delay = wrapper.vm.$t('enableAcceptPaymentsAfter2w')
    const credit = wrapper.vm.$t('enableOnPaymentCreditLimit')
    const toggle = (label: string) => wrapper.findAllComponents(ToggleItem).find(field => field.props('label') === label)
    const limit = () => wrapper.find(`input[aria-label="${wrapper.vm.$t('onPaymentCreditLimit')}"]`)
    const saved = () => store.getters['currencies/find']({ code: 'GRP0' }).settings.attributes
    if (saved().defaultAcceptPaymentsAfter === false) {
      await getToggle(wrapper, delay).trigger('click')
      await waitFor(() => !!saved().defaultAcceptPaymentsAfter)
    }
    await wrapper.vm.$router.push(memberRules)
    await waitFor(() => !!toggle(delay))
    expect(limit().exists()).toBe(false)
    expect(toggle(credit)).toBeUndefined()
    const account = () => store.getters['accounts/current'].settings.attributes
    for (const value of [14 * 24 * 60 * 60, 0, null]) {
      await getToggle(wrapper, delay).trigger('click')
      await waitFor(() => account().acceptPaymentsAfter === value)
    }

    await openSection('account-rules')
    expect(limit().exists()).toBe(false)
    await getToggle(wrapper, credit).trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === 0)
    await limit().trigger('focusin')
    await limit().setValue('25.004')
    await limit().trigger('focusout')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === 250000)
    expect((limit().element as HTMLInputElement).value).toBe('25.00')
    const savedLimit = saved().defaultOnPaymentCreditLimit
    await getToggle(wrapper, credit).trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === false)
    expect(limit().exists()).toBe(false)
    await getToggle(wrapper, credit).trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === savedLimit)
    expect(Number((limit().element as HTMLInputElement).value)).toBe(25)
    await limit().setValue('0')
    await getToggle(wrapper, delay).trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === 0 && saved().defaultAcceptPaymentsAfter === false)

    await wrapper.vm.$router.push(memberRules)
    await waitFor(() => limit().exists())
    expect(toggle(credit)).toBeUndefined()
    expect(toggle(delay)).toBeUndefined()
    await limit().setValue('10')
    await waitFor(() => account().onPaymentCreditLimit > 0)
    for (const value of ['', 'invalid']) {
      await limit().setValue('0')
      await waitFor(() => account().onPaymentCreditLimit === 0)
      await limit().trigger('focusin')
      await limit().setValue(value)
      await limit().trigger('focusout')
      await waitFor(() => account().onPaymentCreditLimit === null)
      expect((limit().element as HTMLInputElement).value).toBe('')
    }
    expect(limit().attributes('placeholder')).toMatch(/^0(\.0+)?$/)
    expect(saved().defaultOnPaymentCreditLimit).toBe(0)

    await openSection('account-rules')
    await limit().setValue('25')
    await waitFor(() => saved().defaultOnPaymentCreditLimit > 0)
    await wrapper.vm.$router.push(memberRules)
    await waitFor(() => limit().exists() && !toggle(credit))
    expect((limit().element as HTMLInputElement).value).toBe('')
    expect(limit().attributes('placeholder')).toMatch(/^25(\.0+)?$/)
  })

  it('saves the currency symbol without sending the creation timestamp', async () => {
    await wrapper.vm.$router.push('/groups/GRP0/admin/edit')
    await waitFor(() => wrapper.text().includes(wrapper.vm.$t('currencySymbol')), true)
    await getInput(wrapper, wrapper.vm.$t('currencySymbol')).setValue('0')
    const { attributes } = await readPatch(`${accounting}/currency`)
    expect(attributes).toHaveProperty('symbol', '0')
    expect(attributes).not.toHaveProperty('created')
  })
})
