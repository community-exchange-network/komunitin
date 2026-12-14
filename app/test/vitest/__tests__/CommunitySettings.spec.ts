import type { VueWrapper } from '@vue/test-utils'
import ToggleItem from '@/components/ToggleItem.vue'
import App from '@/App.vue'
import ConfirmBtn from '@/components/ConfirmBtn.vue'
import GroupStatusField from '@/pages/admin/GroupStatusField.vue'
import { seeds } from '@/server'
import store from '@/store'
import { config } from '@/utils/config'
import { mountComponent, waitFor } from '../utils'

describe('Community settings', () => {
  let wrapper: VueWrapper

  beforeAll(async () => {
    seeds()
    wrapper = await mountComponent(App, { login: true })
  })

  afterAll(() => wrapper.unmount())

  it('updates settings with writable JSON:API fields only', async () => {
    await wrapper.vm.$router.push('/groups/GRP0/admin/settings')
    await waitFor(() => wrapper.text().includes('Community Settings'), true)

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      await waitFor(
        () => wrapper.findAll("input[type='number']").length > 0,
        true,
        'Community settings fields should load'
      )
      // Update the minOffers field to trigger a PATCH request
      await wrapper.findAll("input[type='number']")[0].setValue('2')

      await waitFor(
        () => fetchSpy.mock.calls.some(([url, options]) =>
          url === `${config.SOCIAL_URL}/GRP0/settings` && options?.method === 'PATCH'
        ),
        true,
        'Settings PATCH should be sent',
        3000
      )
      const request = fetchSpy.mock.calls.find(([url, options]) =>
        url === `${config.SOCIAL_URL}/GRP0/settings` && options?.method === 'PATCH'
      )
      const body = JSON.parse(request?.[1]?.body as string)
      expect(Object.keys(body.data)).toEqual(['id', 'type', 'attributes'])
      expect(body.data.attributes.minOffers).toBe(2)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('shows the updated community status after disabling and enabling it', async () => {
    await wrapper.vm.$router.push('/groups/GRP0/admin/settings')
    await waitFor(
      () => wrapper.findComponent(GroupStatusField).exists(),
      true,
      'Community status field should load',
    )

    const actionLabels = () => wrapper.getComponent(GroupStatusField)
      .findAllComponents(ConfirmBtn)
      .map((button) => button.props('label'))
    const transition = async (
      actionLabel: string,
      statusText: string,
      nextActionLabel: string,
      status: 'active' | 'disabled',
    ) => {
      const statusField = wrapper.getComponent(GroupStatusField)
      const action = statusField.findAllComponents(ConfirmBtn)
        .find((button) => button.props('label') === actionLabel)
      expect(action, `${actionLabel} action should be available`).toBeDefined()

      action?.vm.$emit('confirm')

      await waitFor(
        () => wrapper.getComponent(GroupStatusField).text().includes(statusText),
        true,
        `Community status should show "${statusText}"`,
      )
      expect(actionLabels()).toEqual([nextActionLabel])
      await waitFor(
        () => store.getters['currencies/find']({ code: 'GRP0' }).attributes.status,
        status,
        `Currency status should be "${status}"`,
      )
    }

    expect(wrapper.getComponent(GroupStatusField).text()).toContain('The community is active.')
    expect(actionLabels()).toEqual(['Disable Community'])

    await transition(
      'Disable Community',
      'The community is disabled. Transfers are unavailable.',
      'Enable Community',
      'disabled',
    )
    await transition('Enable Community', 'The community is active.', 'Disable Community', 'active')
  })

  it('shows account controls for opt-in rules and hides community-disabled rules', async () => {
    const delay = wrapper.vm.$t('enableAcceptPaymentsAfter2w')
    const credit = wrapper.vm.$t('enableOnPaymentCreditLimit')
    const toggle = (label: string) => wrapper.findAllComponents(ToggleItem).find(field => field.props('label') === label)
    const limit = () => wrapper.find(`input[aria-label="${wrapper.vm.$t('onPaymentCreditLimit')}"]`)
    const saved = () => store.getters['currencies/find']({ code: 'GRP0' }).settings.attributes
    await wrapper.vm.$router.push('/settings')
    await waitFor(() => !!toggle(delay))
    expect(limit().exists()).toBe(false)
    expect(toggle(credit)).toBeUndefined()
    const account = () => store.getters['accounts/current'].settings.attributes
    for (const value of [14 * 24 * 60 * 60, 0, null]) {
      await toggle(delay).get('.q-toggle').trigger('click')
      await waitFor(() => account().acceptPaymentsAfter === value)
    }

    await wrapper.vm.$router.push('/groups/GRP0/admin/settings')
    await waitFor(() => !!toggle(credit))
    expect(limit().exists()).toBe(false)
    await toggle(credit).get('.q-toggle').trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === 0)
    await limit().trigger('focusin')
    await limit().setValue('25.004')
    await limit().trigger('focusout')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === 250000)
    expect((limit().element as HTMLInputElement).value).toBe('25.00')
    const savedLimit = saved().defaultOnPaymentCreditLimit
    await toggle(credit).get('.q-toggle').trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === false)
    expect(limit().exists()).toBe(false)
    await toggle(credit).get('.q-toggle').trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === savedLimit)
    expect(Number((limit().element as HTMLInputElement).value)).toBe(25)
    await limit().setValue('0')
    await toggle(delay).get('.q-toggle').trigger('click')
    await waitFor(() => saved().defaultOnPaymentCreditLimit === 0 && saved().defaultAcceptPaymentsAfter === false)

    await wrapper.vm.$router.push('/settings')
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

    await wrapper.vm.$router.push('/groups/GRP0/admin/settings')
    await waitFor(() => !!toggle(credit))
    await limit().setValue('25')
    await waitFor(() => saved().defaultOnPaymentCreditLimit > 0)
    await wrapper.vm.$router.push('/settings')
    await waitFor(() => limit().exists() && !toggle(credit))
    expect((limit().element as HTMLInputElement).value).toBe('')
    expect(limit().attributes('placeholder')).toMatch(/^25(\.0+)?$/)
  })

  it('saves the currency symbol without sending the creation timestamp', async () => {
    await wrapper.vm.$router.push('/groups/GRP0/admin/edit')
    const symbol = `input[aria-label="${wrapper.vm.$t('currencySymbol')}"]`
    await waitFor(() => wrapper.find(symbol).exists(), true)

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    onTestFinished(() => fetchSpy.mockRestore())
    const patchBody = () => fetchSpy.mock.calls.find(([url, options]) =>
      url === `${config.ACCOUNTING_URL}/GRP0/currency` && options?.method === 'PATCH'
    )?.[1]?.body
    await wrapper.get(symbol).setValue('0')
    await waitFor(() => !!patchBody(), true)
    const { attributes } = JSON.parse(patchBody() as string).data
    expect(attributes).toHaveProperty('symbol', '0')
    expect(attributes).not.toHaveProperty('created')
  })
})
