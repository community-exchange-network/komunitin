import type { VueWrapper } from '@vue/test-utils'
import App from '@/App.vue'
import server, { seeds } from '@/server'
import { mountComponent, waitFor } from '../utils'

describe('Member contact details', () => {
  let wrapper: VueWrapper
  const input = (label: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]:enabled`)
  const contactList = () => wrapper.get('main [role="list"]').text()

  beforeEach(async () => {
    seeds()
    const member = server.schema.db.members[0]
    server.schema.db.members.update(member.id, {
      contacts: [
        { type: 'phone', value: '+34 666 77 88 99' },
        { type: 'email', value: 'contact@example.com' },
        { type: 'telegram', value: '@example' }
      ]
    })
    wrapper = await mountComponent(App, { login: true, urlPath: `/groups/GRP0/members/${member.code}` })
    await waitFor(() => wrapper.find('a[aria-label="Edit profile"]').exists())
    await wrapper.get('a[aria-label="Edit profile"]').trigger('click')
    await waitFor(() => wrapper.find('input[aria-label="Phone"]').exists())
  })

  afterEach(() => wrapper.unmount())

  it('shows invalid contact details and keeps the saved email on the profile', async () => {
    for (const [label, typo] of Object.entries({
      Phone: '123-45O6',
      Email: 'contact.example.com',
      Telegram: '@two words',
      WhatsApp: '+34 6O6',
      Website: 'https://'
    })) {
      const field = wrapper.get(`label:has(input[aria-label="${label}"]:enabled)`)
      const control = field.get('input')
      control.element.focus()
      await control.setValue(typo)
      control.element.blur()
      await waitFor(() => field.text().includes('Invalid value'))
    }

    await input('Telegram').setValue('@corrected')
    await waitFor(() => wrapper.text().includes('All changes have been saved!'))
    await wrapper.get('#back').trigger('click')
    await waitFor(() => wrapper.text().includes('@corrected'))
    expect(contactList()).toContain('contact@example.com')
    expect(contactList()).not.toContain('contact.example.com')
  })

  it('lets a member edit, add and clear contacts and see the result on their profile', async () => {
    expect(input('Phone').element.value).toBe('+34 666 77 88 99')
    expect(input('Telegram').element.value).toBe('@example')
    expect(input('Website').element.value).toBe('')
    expect(input('WhatsApp').element.value).toBe('')
    const loginEmail = () => wrapper.get<HTMLInputElement>('input[name="email"]:disabled').element.value
    const originalLoginEmail = loginEmail()
    expect(input('Email').element.value).toBe('contact@example.com')

    await input('Telegram').setValue('@newhandle')
    await input('Email').setValue('updated@example.com')
    await input('Website').setValue('https://example.com')
    const phone = wrapper.get('label:has(input[aria-label="Phone"])')
    await phone.get('[role="button"][aria-label="Clear"]').trigger('click')
    await waitFor(() => wrapper.text().includes('All changes have been saved!'))

    await wrapper.get('#back').trigger('click')
    await waitFor(() => wrapper.text().includes('https://example.com'))
    expect(contactList()).toContain('@newhandle')
    expect(contactList()).toContain('updated@example.com')
    expect(contactList()).toContain('Email')
    expect(contactList()).not.toContain('Phone')

    await wrapper.get('a[aria-label="Edit profile"]').trigger('click')
    await waitFor(() => wrapper.find('input[aria-label="Email"]:enabled').exists())
    const emailField = wrapper.get('label:has(input[aria-label="Email"]:enabled)')
    await emailField.get('[role="button"][aria-label="Clear"]').trigger('click')
    await wrapper.get('label:has(input[aria-label="Website"]) [aria-label="Clear"]').trigger('click')
    await waitFor(() => wrapper.text().includes('All changes have been saved!'))
    expect(loginEmail()).toBe(originalLoginEmail)

    await wrapper.get('#back').trigger('click')
    await waitFor(() => wrapper.text().includes('@newhandle'))
    expect(contactList()).toContain('@newhandle')
    expect(contactList()).not.toContain('Email')
    expect(contactList()).not.toContain('Website')
  })
})
