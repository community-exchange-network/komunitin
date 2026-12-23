import type { VueWrapper } from '@vue/test-utils'
import App from '@/App.vue'
import server, { seeds } from '@/server'
import { config } from '@/utils/config'
import { mountComponent, waitFor } from '../utils'
import { capturePatches } from '../utils/requests'

describe('Existing profile updates', () => {
  let wrapper: VueWrapper

  beforeAll(async () => {
    seeds()
    const member = (server.schema as any).members.first()
    member.update({ location: null })
    member.group.update({ location: null })
    wrapper = await mountComponent(App, { login: true })
  })

  afterAll(() => wrapper.unmount())

  it('saves a profile when neither the member nor the community has a location', async () => {
    await wrapper.vm.$router.push('/profile')
    await waitFor(() => wrapper.find("input[name='name']").exists(), true, 'Profile form should load')

    const member = wrapper.vm.$store.getters.myMember
    const { image, description, address } = member.attributes
    const readPatch = capturePatches()
    await wrapper.get("input[name='name']").setValue('Updated profile name')
    const patch = await readPatch(`${config.SOCIAL_URL}/GRP0/members/${member.id}`)
    expect(patch.attributes).toEqual({ image, name: 'Updated profile name', description, location: null, address })
  })
})
