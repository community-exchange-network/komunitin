import type { VueWrapper } from '@vue/test-utils'
import App from '@/App.vue'
import server, { seeds } from '@/server'
import { mountComponent, waitFor } from '../utils'

describe('Member contact details', () => {
  let wrapper: VueWrapper

  beforeAll(async () => {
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
  })

  afterAll(() => wrapper.unmount())

  it('lets a member edit, add and clear contacts and see the result on their profile', async () => {
    await waitFor(() => wrapper.find('a[aria-label="Edit profile"]').exists())
    await wrapper.get('a[aria-label="Edit profile"]').trigger('click')
    const input = (label: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`)
    await waitFor(() => wrapper.find('input[aria-label="Phone"]').exists())
    expect(input('Phone').element.value).toBe('+34 666 77 88 99')
    expect(input('Telegram').element.value).toBe('@example')
    expect(input('Website').element.value).toBe('')
    expect(input('WhatsApp').element.value).toBe('')
    const contactEmail = () => wrapper.get<HTMLInputElement>('input[aria-label="Email"]:enabled')
    const loginEmail = () => wrapper.get<HTMLInputElement>('input[name="email"]:disabled').element.value
    const originalLoginEmail = loginEmail()
    expect(contactEmail().element.value).toBe('contact@example.com')

    const website = input('Website')
    website.element.focus()
    await website.setValue('https://')
    website.element.blur()
    await waitFor(() => wrapper.text().includes('Enter a website address'))
    expect(website.element.value).toBe('https://')
    expect(wrapper.text()).toContain('No changes so far.')

    await input('Telegram').setValue('@newhandle')
    await contactEmail().setValue('updated@example.com')
    await website.setValue('https://example.com')
    await waitFor(() => !wrapper.text().includes('Enter a website address'))
    const phone = wrapper.get('label:has(input[aria-label="Phone"])')
    await phone.get('[role="button"][aria-label="Clear"]').trigger('click')
    await waitFor(() => wrapper.text().includes('All changes have been saved!'))

    await wrapper.get('#back').trigger('click')
    await waitFor(() => wrapper.text().includes('https://example.com'))
    const contactList = () => wrapper.get('main [role="list"]').text()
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
