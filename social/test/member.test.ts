import { after, before, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert'
import request from 'supertest'
import { privilegedDb, tenantDb } from '../src/server/multitenant'
import prisma from '../src/utils/prisma'
import { Scope } from '../src/server/context'
import { auth, serviceAuth, signJwt } from './mocks/auth'
import { accountingAccountHref } from './mocks/accounting'
import {
  memberDeletionToken,
  getAccountingRequestPaths,
  getAuthTokenRequests,
  getIdentityDeleteRequests,
  setIdentityDeleteStatus,
  getNotificationsEvents,
  setNotificationsEventStatus,
  resetMockState,
  seedAccountingAccount,
  seedAccountingCurrency,
  setAccountingAccountDeleteStatus,
  setAccountingAccountPatchStatus,
} from './mocks/handlers'
import { resetDb, seedGroup, seedGroupAdmin, seedMember, seedMemberUser, seedPost, seedUser } from './mocks/seed'
import { setupTestServer, teardownTestServer } from './mocks/server'
import { toUuid } from './mocks/utils'

let app: any
const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z2ioAAAAASUVORK5CYII=',
  'base64',
)

before(async () => {
  const server = await setupTestServer()
  app = server.app
})

after(async () => {
  await teardownTestServer()
})

describe('Members endpoints', () => {
  beforeEach(async () => {
    await resetDb()
    resetMockState()
  })

  test('POST /:code/members requires JWT', async () => {
    await seedGroup({ tenantId: 'members-auth', status: 'active', access: 'public' })

    await request(app)
      .post('/members-auth/members')
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'New Member',
          },
        },
      })
      .expect(401)
  })

  test('POST /:code/members creates draft member linked to authenticated user', async () => {
    const group = await seedGroup({
      tenantId: 'members-create',
      status: 'active',
      access: 'public',
      settings: {
        allowAnonymousMemberList: true,
        defaultGroupEmailFrequency: 'weekly',
      },
    })
    const user = await auth('member-create-user')

    const res = await request(app)
      .post('/members-create/members')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'Alice Member',
            description: 'Member description',
            location: null,
          },
        },
      })
      .expect(201)

    assert.strictEqual(res.body.data.type, 'members')
    assert.strictEqual(res.body.data.attributes.name, 'Alice Member')
    assert.strictEqual(res.body.data.attributes.status, 'draft')
    assert.strictEqual(res.body.data.attributes.code, 'members-create0000')
    assert.deepStrictEqual(res.body.data.attributes.address, {})
    assert.deepStrictEqual(res.body.data.attributes.contacts, [])
    assert.strictEqual(res.body.data.attributes.location, null)
    assert.strictEqual(res.body.data.relationships.group.data.id, group.id)

    const list = await request(app)
      .get('/members-create/members')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200)

    assert.strictEqual(list.body.data.length, 0)

    const draftList = await request(app)
      .get('/members-create/members?filter[status]=draft')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200)

    assert.strictEqual(draftList.body.data.length, 1)
    assert.strictEqual(draftList.body.data[0].attributes.name, 'Alice Member')
    assert.deepStrictEqual(draftList.body.data[0].attributes.contacts, [])

    const db = tenantDb(prisma, 'members-create')
    const relation = await db.memberUser.findFirstOrThrow({ where: { memberId: res.body.data.id } })
    assert.match(relation.id, /^[0-9a-f-]{36}$/)
    assert.deepStrictEqual(relation.settings, {
      notifications: { myAccount: true, group: true },
      emails: { myAccount: true, group: 'weekly' },
    })
  })

  test('POST /:code/members rejects javascript website URLs', async () => {
    await seedGroup({ tenantId: 'website-contacts' })
    const user = await auth('contact-owner')
    await request(app)
      .post('/website-contacts/members')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'Contact owner',
            contacts: [{ type: 'website', value: 'javascript:alert(1)' }],
          },
        },
      })
      .expect(400)
  })

  test('POST /:code/members allows repeated member creation by the same user', async () => {
    await seedGroup({ tenantId: 'members-repeated', status: 'active', access: 'public' })
    const user = await auth('member-repeated-user')
    const create = (name: string) => request(app)
      .post('/members-repeated/members')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ data: { type: 'members', attributes: { name } } })

    const first = await create('First Member').expect(201)
    const second = await create('Second Member').expect(201)

    assert.notStrictEqual(first.body.data.id, second.body.data.id)
    assert.strictEqual(first.body.data.attributes.name, 'First Member')
    assert.strictEqual(second.body.data.attributes.name, 'Second Member')

    const db = tenantDb(prisma, 'members-repeated')
    assert.strictEqual(await db.member.count(), 2)
    assert.strictEqual(await db.memberUser.count({ where: { userId: user.id } }), 2)
  })

  test('POST /:code/members accepts a partial address', async () => {
    await seedGroup({ tenantId: 'members-partial-address', status: 'active', access: 'public' })
    const user = await auth('member-partial-address-user')

    const res = await request(app)
      .post('/members-partial-address/members')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'Partial Address Member',
            address: {
              addressLocality: 'Riverdale',
            },
          },
        },
      })
      .expect(201)

    assert.deepStrictEqual(res.body.data.attributes.address, {
      addressLocality: 'Riverdale',
    })
  })

  for (const { name, suffixes, expected, deleted } of [
    { name: 'increments the latest numeric code instead of the maximum', suffixes: ['0137', '0000', '0002', '9', '0010', 'Special'], expected: '0011' },
    { name: 'skips occupied codes after the latest numeric code', suffixes: ['0137', '0012', '0011', '0010'], expected: '0013' },
    { name: 'starts at 0000 when no numeric suffix exists', suffixes: ['', 'Special', '9999suffix'], expected: '0000' },
    { name: 'allows more than four digits', suffixes: ['9999'], expected: '10000' },
    { name: 'skips occupied codes beyond four digits', suffixes: ['10000', '9999'], expected: '10001' },
    { name: 'treats differently padded numeric suffixes as occupied', suffixes: ['11', '0010'], expected: '0012' },
    { name: 'keeps deleted member codes reserved', suffixes: ['0137', '0022', '0021', '0020'], expected: '0023', deleted: new Date() },
  ]) {
    test(`POST /:code/members ${name}`, async () => {
      const tenantId = 'members.code'
      await seedGroup({ tenantId, status: 'active', access: 'public' })
      for (const [index, suffix] of suffixes.entries()) {
        await seedMember({
          tenantId,
          code: `${tenantId}${suffix}`,
          deleted,
          created: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
          // Editing an older member must not move it to the end of the sequence.
          updated: new Date(Date.UTC(2026, 0, 2, 0, 0, suffixes.length - index)),
        })
      }
      await seedMember({ tenantId, code: 'membersXcode99999' })
      await seedGroup({ tenantId: 'other-group' })
      await seedMember({ tenantId: 'other-group', code: `${tenantId}99999` })
      const user = await auth('member-code-user')

      const res = await request(app)
        .post(`/${tenantId}/members`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ data: { type: 'members', attributes: { name: 'New Member' } } })
        .expect(201)

      assert.strictEqual(res.body.data.attributes.code, `${tenantId}${expected}`)
    })
  }

  test('POST /:code/members accepts explicit code only if admin', async () => {
    await seedGroup({ tenantId: 'members-create-code', status: 'active', access: 'public' })
    const user = await auth('member-create-code-user')
    const admin = await auth('member-create-code-admin')
    await seedGroupAdmin({ tenantId: 'members-create-code', userId: admin.id })

    const data = {
        data: {
          type: 'members',
          attributes: {
            code: 'custom-member',
            name: 'Custom Member',
          },
        },
      }

    await request(app)
      .post('/members-create-code/members')
      .set('Authorization', `Bearer ${user.token}`)
      .send(data)
      .expect(400)
    
    const adminRes = await request(app)
      .post('/members-create-code/members')
      .set('Authorization', `Bearer ${admin.token}`)
      .send(data)
      .expect(201)

    assert.strictEqual(adminRes.body.data.attributes.code, 'custom-member')
  })

  test('GET /:code/members lists active members in code order', async () => {
    const group = await seedGroup({ tenantId: 'members-list-anon', status: 'active', access: 'public' })
    await seedMember({ tenantId: 'members-list-anon', code: 'public-active', name: 'Alpha', status: 'active', access: 'public', created: new Date('2026-01-01T00:00:00Z') })
    await seedMember({ tenantId: 'members-list-anon', code: 'group-active', name: 'Zeta', status: 'active', access: 'group', created: new Date('2026-01-02T00:00:00Z') })
    await seedMember({ tenantId: 'members-list-anon', code: 'public-pending', status: 'pending', access: 'public' })

    const res = await request(app)
      .get('/members-list-anon/members')
      .expect(200)

    assert.deepStrictEqual(res.body.data.map((member: any) => member.attributes.code), ['group-active', 'public-active'])
    assert.strictEqual(res.body.data[0].relationships.group.data.id, group.id)
  })

  test('anonymous member listing returns minimal restricted profiles, including account lookups', async () => {
    const tenantId = 'members-minimal'
    const group = await seedGroup({ tenantId, settings: { allowAnonymousMemberList: true } })
    const accountId = toUuid('minimal-account')
    const member = await seedMember({
      tenantId, access: 'group', accountId,
      image: { url: 'https://example.org/avatar.png' },
      contacts: [{ type: 'email', value: 'private@example.org' }],
    })
    const disabledAccountId = toUuid('disabled-account')
    await seedMember({ tenantId, status: 'disabled', access: 'group', accountId: disabledAccountId })
    const outsider = await auth('minimal-outsider')

    for (const token of [null, outsider.token]) {
      const query = request(app).get(`/${tenantId}/members?filter[account]=${accountId},${disabledAccountId}&filter[status]=active,disabled&include=group&near=0,0`)
      if (token) query.set('Authorization', `Bearer ${token}`)
      const res = await query.expect(200)
      assert.strictEqual(res.body.meta.count, 1)
      assert.strictEqual(res.body.data.length, 1)
      assert.strictEqual(res.body.data[0].id, member.id)
      assert.deepStrictEqual(res.body.data[0].attributes, { code: member.code, name: member.name, image: member.image })
      assert.deepStrictEqual(Object.keys(res.body.data[0].relationships).sort(), ['account', 'group'])
      assert.strictEqual(res.body.data[0].relationships.account.data.id, accountId)
      assert.strictEqual(res.body.included[0].id, group.id)
    }
  })

  test('member listing preserves sort order across full and minimal profiles', async () => {
    const tenantId = 'members-mixed-sort'
    const group = await seedGroup({ tenantId, settings: { allowAnonymousMemberList: true } })
    const members = await Promise.all(['public', 'group', 'public', 'private'].map((access, index) =>
      seedMember({ tenantId, code: `member-${index}`, name: `Member ${index}`, access }),
    ))

    for (const sort of ['code', '-code', 'name', '-name']) {
      const res = await request(app)
        .get(`/${tenantId}/members?sort=${sort}&include=group`)
        .expect(200)

      const expected = sort.startsWith('-') ? members.toReversed() : members
      assert.deepStrictEqual(res.body.data.map((member: any) => member.id), expected.map(member => member.id))
      assert.deepStrictEqual(res.body.data.map((member: any) => member.attributes.status), expected.map(member => member.access === 'public' ? 'active' : undefined))
      assert.deepStrictEqual(res.body.included.map((resource: any) => resource.id), [group.id])
    }
  })

  test('protected member queries return an empty collection when no full profiles are readable', async () => {
    await seedGroup({ tenantId: 'members-anon-query' })
    await seedMember({ tenantId: 'members-anon-query', access: 'group' })
    const outsider = await auth('members-query-outsider')
    await seedGroup({ tenantId: 'members-query-other' })
    await seedMember({ tenantId: 'members-query-other', userId: outsider.id })
    await seedGroupAdmin({ tenantId: 'members-query-other', userId: outsider.id })

    for (const token of [null, outsider.token]) {
      for (const query of [
        'filter[created][gt]=2026-01-01T00:00:00Z',
        'filter[type]=personal',
        'filter[access]=group',
        'sort=created',
        'sort=-updated',
        'sort=distance&near=0,0',
      ]) {
        const req = request(app).get(`/members-anon-query/members?${query}`)
        if (token) req.set('Authorization', `Bearer ${token}`)
        const res = await req.expect(200)
        assert.deepStrictEqual(res.body.data, [])
        assert.strictEqual(res.body.meta.count, 0)
      }
    }
  })

  test('protected member queries select full profiles before filtering and pagination', async () => {
    const tenantId = 'members-protected-query'
    await seedGroup({ tenantId })
    const owner = await auth('members-query-owner')
    const admin = await auth('members-query-admin')
    await seedGroupAdmin({ tenantId, userId: admin.id })
    const profiles = [
      { code: 'a-private', access: 'private' },
      { code: 'b-public', access: 'public' },
      { code: 'c-group', access: 'group' },
      { code: 'd-owned', access: 'private', userId: owner.id },
    ]
    for (const [index, profile] of profiles.entries()) {
      await seedMember({
        tenantId, ...profile,
        created: new Date(`2026-01-0${index + 2}T00:00:00Z`),
        updated: new Date(`2026-01-0${index + 2}T00:00:00Z`),
        longitude: index,
        latitude: 0,
      })
    }
    await seedMember({ tenantId, code: 'e-old-public', created: new Date('2025-01-01T00:00:00Z') })

    for (const { token, codes } of [
      { token: null, codes: ['b-public'] },
      { token: owner.token, codes: ['b-public', 'c-group', 'd-owned'] },
      { token: admin.token, codes: profiles.map(({ code }) => code) },
    ]) {
      for (const query of [
        'filter[created][gt]=2026-01-01T00:00:00Z',
        'filter[type]=personal',
        'filter[access]=public,group,private',
        'sort=created',
        'sort=updated',
        'sort=distance&near=0,0',
      ]) {
        // Exclude the older public profile except when testing the date filter itself.
        const filter = query.startsWith('filter[created]') ? '' : `&filter[code]=${profiles.map(({ code }) => code).join(',')}`
        for (let page = 0; page < codes.length; page++) {
          const req = request(app).get(`/${tenantId}/members?${query}${filter}&page[size]=1&page[after]=${page}`)
          if (token) req.set('Authorization', `Bearer ${token}`)
          const res = await req.expect(200)
          assert.strictEqual(res.body.meta.count, codes.length)
          assert.deepStrictEqual(res.body.data.map((member: any) => member.attributes.code), [codes[page]])
          assert.strictEqual(res.body.data[0].attributes.status, 'active')
        }
      }
    }
  })

  test('member listing preserves ownership and requires active membership for full group profiles', async () => {
    const tenantId = 'members-list-permissions'
    const group = await seedGroup({ tenantId, settings: { allowAnonymousMemberList: true } })
    const owner = await auth('members-list-permissions-owner')
    const owned = await seedMember({ tenantId, access: 'private', status: 'pending', userId: owner.id })
    const groupProfile = await seedMember({ tenantId, access: 'group' })
    const privateProfile = await seedMember({ tenantId, access: 'private' })

    for (const status of ['pending', 'active'] as const) {
      await tenantDb(prisma, tenantId).member.update({ where: { id: owned.id }, data: { status } })
      const res = await request(app)
        .get(`/${tenantId}/members?filter[status]=active,pending&include=group`)
        .set('Authorization', `Bearer ${owner.token}`)
        .expect(200)

      assert.strictEqual(res.body.data.length, 3)
      assert.deepStrictEqual(res.body.included.map(({ id }: { id: string }) => id), [group.id])
      const profiles = new Map<string, any>(res.body.data.map((member: any) => [member.id, member.attributes]))
      assert.strictEqual(profiles.get(owned.id).code, owned.code)
      assert.strictEqual(profiles.get(owned.id).status, status)
      assert.strictEqual(profiles.get(groupProfile.id).code, groupProfile.code)
      assert.strictEqual(profiles.get(groupProfile.id).status, status === 'active' ? groupProfile.status : undefined)
      assert.strictEqual(profiles.get(privateProfile.id).code, privateProfile.code)
      assert.strictEqual(profiles.get(privateProfile.id).status, undefined)
    }
  })

  test('GET /:code/members resolves a pending member by code', async () => {
    await seedGroup({
      tenantId: 'members-code-identity',
      status: 'active',
      access: 'public',
      settings: { allowAnonymousMemberList: false },
    })
    const owner = await auth('members-code-identity-owner')
    await seedMember({
      tenantId: 'members-code-identity',
      code: 'pending-member',
      status: 'pending',
      access: 'private',
      userId: owner.id,
    })

    const ownerRes = await request(app)
      .get('/members-code-identity/members?filter[code]=pending-member')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200)

    assert.strictEqual(ownerRes.body.data.length, 1)
    assert.strictEqual(ownerRes.body.data[0].attributes.status, 'pending')
  })

  test('GET /:code/members resolves disabled and suspended members by account', async () => {
    const disabledAccount = toUuid('members-account-identity-disabled')
    const suspendedAccount = toUuid('members-account-identity-suspended')
    const deletedAccount = toUuid('members-account-identity-deleted')
    await seedGroup({ tenantId: 'members-account-identity', status: 'active', access: 'public' })
    const admin = await auth('members-account-identity-admin')
    await seedGroupAdmin({ tenantId: 'members-account-identity', userId: admin.id })
    await seedMember({
      tenantId: 'members-account-identity',
      code: 'disabled-member',
      status: 'disabled',
      access: 'private',
      accountId: disabledAccount,
    })
    await seedMember({
      tenantId: 'members-account-identity',
      code: 'suspended-member',
      status: 'suspended',
      access: 'private',
      accountId: suspendedAccount,
    })
    await seedMember({
      tenantId: 'members-account-identity',
      code: 'deleted-member',
      status: 'deleted',
      access: 'private',
      accountId: deletedAccount,
      deleted: new Date(),
    })

    const adminRes = await request(app)
      .get(`/members-account-identity/members?filter[account]=${disabledAccount},${suspendedAccount},${deletedAccount}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    assert.deepStrictEqual(
      adminRes.body.data.map((member: any) => member.attributes.code).sort(),
      ['disabled-member', 'suspended-member'],
    )
  })

  test('GET /:code/members preserves explicit status filters for identity lookups', async () => {
    const accountId = toUuid('members-identity-status-account')
    await seedGroup({ tenantId: 'members-identity-status', status: 'active', access: 'public' })
    const admin = await auth('members-identity-status-admin')
    await seedGroupAdmin({ tenantId: 'members-identity-status', userId: admin.id })
    await seedMember({
      tenantId: 'members-identity-status',
      code: 'pending-by-code',
      status: 'pending',
      access: 'private',
    })
    await seedMember({
      tenantId: 'members-identity-status',
      code: 'disabled-by-account',
      status: 'disabled',
      access: 'private',
      accountId,
    })

    const codeRes = await request(app)
      .get('/members-identity-status/members?filter[code]=pending-by-code&filter[status]=active')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    const accountRes = await request(app)
      .get(`/members-identity-status/members?filter[account]=${accountId}&filter[status]=active`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    assert.strictEqual(codeRes.body.data.length, 0)
    assert.strictEqual(accountRes.body.data.length, 0)
  })

  test('inactive memberships grant restricted member-list access to linked members', async () => {
    await seedGroup({
      tenantId: 'members-draft-access',
      status: 'active',
      access: 'public',
      settings: { allowAnonymousMemberList: false },
    })
    const user = await auth('members-draft-access-user')
    let draftId = ''
    for (const status of ['draft', 'pending', 'disabled', 'suspended'] as const) {
      const member = await seedMember({
        tenantId: 'members-draft-access',
        code: `member-${status}`,
        status,
        access: 'private',
        userId: user.id,
      })
      if (status === 'draft') {
        draftId = member.id
      }
    }
    const listRes = await request(app)
      .get('/members-draft-access/members?filter[status]=draft,pending,disabled,suspended')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200)

    assert.deepStrictEqual(
      listRes.body.data.map((member: any) => member.attributes.code).sort(),
      ['member-disabled', 'member-draft', 'member-pending', 'member-suspended'],
    )

    await request(app)
      .get(`/members-draft-access/members/${draftId}`)
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200)
  })

  test('GET /:code/members?include=account includes external account references', async () => {
    const accountId = toUuid('members-include-account-public-active')
    await seedGroup({ tenantId: 'members-include-account', status: 'active', access: 'public' })
    await seedMember({
      tenantId: 'members-include-account',
      code: 'public-active',
      status: 'active',
      access: 'public',
      accountId,
    })

    const res = await request(app)
      .get('/members-include-account/members?include=account')
      .expect(200)

    assert.strictEqual(res.body.data.length, 1)
    assert.strictEqual(res.body.data[0].relationships.account.data.type, 'accounts')
    assert.strictEqual(res.body.data[0].relationships.account.data.id, accountId)
    assert.strictEqual(res.body.data[0].relationships.account.data.meta.external, true)
    assert.strictEqual(res.body.data[0].relationships.account.data.meta.href, accountingAccountHref('members-include-account', accountId))

    assert.ok(Array.isArray(res.body.included))
    assert.strictEqual(res.body.included.length, 1)
    assert.deepStrictEqual(res.body.included[0], {
      type: 'accounts',
      id: accountId,
      meta: {
        external: true,
        href: accountingAccountHref('members-include-account', accountId),
      },
    })
    assert.deepStrictEqual(getAccountingRequestPaths(), [])
  })

  test('GET /:code/members filters by account id', async () => {
    const accountOne = toUuid('members-filter-account-one')
    const accountTwo = toUuid('members-filter-account-two')
    const accountThree = toUuid('members-filter-account-three')
    await seedGroup({ tenantId: 'members-filter-account', status: 'active', access: 'public' })
    await seedMember({
      tenantId: 'members-filter-account',
      code: 'account-one',
      status: 'active',
      access: 'public',
      accountId: accountOne,
    })
    await seedMember({
      tenantId: 'members-filter-account',
      code: 'account-two',
      status: 'active',
      access: 'public',
      accountId: accountTwo,
    })
    await seedMember({
      tenantId: 'members-filter-account',
      code: 'account-three',
      status: 'active',
      access: 'public',
      accountId: accountThree,
    })

    const single = await request(app)
      .get(`/members-filter-account/members?filter[account]=${accountOne}`)
      .expect(200)

    assert.deepStrictEqual(
      single.body.data.map((member: any) => member.attributes.code),
      ['account-one'],
    )

    const multiple = await request(app)
      .get(`/members-filter-account/members?filter[account]=${accountOne},${accountThree}`)
      .expect(200)

    assert.deepStrictEqual(
      multiple.body.data.map((member: any) => member.attributes.code).sort(),
      ['account-one', 'account-three'],
    )
  })

  test('GET /:code/members defaults to active status and still allows owner to request drafts explicitly', async () => {
    await seedGroup({ tenantId: 'members-list-owner', status: 'active', access: 'public' })
    const owner = await auth('member-owner')
    const outsider = await auth('member-outsider')

    await seedMember({
      tenantId: 'members-list-owner',
      code: 'owner-draft',
      status: 'draft',
      access: 'private',
      userId: owner.id,
    })

    const ownerDefaultRes = await request(app)
      .get('/members-list-owner/members')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200)

    assert.strictEqual(ownerDefaultRes.body.data.length, 0)

    const ownerDraftRes = await request(app)
      .get('/members-list-owner/members?filter[status]=draft')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200)

    assert.strictEqual(ownerDraftRes.body.data.length, 1)
    assert.strictEqual(ownerDraftRes.body.data[0].attributes.code, 'owner-draft')

    const outsiderRes = await request(app)
      .get('/members-list-owner/members?filter[status]=draft')
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(200)

    assert.strictEqual(outsiderRes.body.data.length, 0)
  })

  test('GET /:code/members returns all members to group admin', async () => {
    await seedGroup({ tenantId: 'members-list-admin', status: 'active', access: 'public' })
    await seedMember({ tenantId: 'members-list-admin', code: 'draft-one', status: 'draft', access: 'private' })
    await seedMember({ tenantId: 'members-list-admin', code: 'pending-two', status: 'pending', access: 'private' })
    await seedMember({ tenantId: 'members-list-admin', code: 'active-three', status: 'active', access: 'group' })

    const admin = await auth('member-admin')
    await seedGroupAdmin({ tenantId: 'members-list-admin', userId: admin.id })

    const res = await request(app)
      .get('/members-list-admin/members?filter[status]=draft,active,pending')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    assert.strictEqual(res.body.data.length, 3)
  })

  test('GET /:code/members/:member enforces access control', async () => {
    await seedGroup({ tenantId: 'members-get-one', status: 'active', access: 'public' })
    const publicMember = await seedMember({
      tenantId: 'members-get-one',
      code: 'visible',
      status: 'active',
      access: 'public',
    })
    const privateDraft = await seedMember({
      tenantId: 'members-get-one',
      code: 'hidden',
      status: 'draft',
      access: 'private',
    })

    await request(app)
      .get(`/members-get-one/members/${publicMember.id}`)
      .expect(200)

    await request(app)
      .get(`/members-get-one/members/${privateDraft.id}`)
      .expect(403)
  })

  test('member post counts exclude expired, unpublished and inaccessible posts', async () => {
    const tenantId = 'members-post-counts'
    await seedGroup({ tenantId, status: 'active', access: 'public' })
    const owner = await auth('post-counts-owner')
    const member = await seedMember({
      tenantId,
      status: 'active',
      access: 'public',
      userId: owner.id,
    })
    const base = { tenantId, memberId: member.id, type: 'offers', status: 'published', access: 'public' } as const
    await seedPost(base)
    await seedPost({ ...base, access: 'private' })
    await seedPost({ ...base, expires: new Date('2000-01-01') })
    await seedPost({ ...base, type: 'needs', status: 'draft' })

    const publicRes = await request(app)
      .get(`/${tenantId}/members/${member.id}`)
      .expect(200)
    assert.strictEqual(publicRes.body.data.relationships.offers.meta.count, 1)

    const ownerRes = await request(app)
      .get(`/${tenantId}/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200)
    const relationships = ownerRes.body.data.relationships
    assert.strictEqual(relationships.offers.meta.count, 2)
    assert.strictEqual(relationships.needs.meta.count, 0)

    const related = new URL(relationships.offers.links.related)
    assert.strictEqual(related.searchParams.get('filter[status]'), 'published')
    assert.strictEqual(related.searchParams.get('filter[expired]'), 'false')
    const posts = await request(app)
      .get(related.pathname + related.search)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200)
    assert.strictEqual(posts.body.meta.count, 2)
    assert.strictEqual(posts.body.data.length, 2)
  })

  test('GET /:code/members/:member allows service read access for non-public member', async () => {
    await seedGroup({ tenantId: 'members-read-all-one', status: 'pending', access: 'private' })
    const hiddenMember = await seedMember({
      tenantId: 'members-read-all-one',
      code: 'hidden-member',
      status: 'draft',
      access: 'private',
    })

    const serviceUser = await serviceAuth()
    const res = await request(app)
      .get(`/members-read-all-one/members/${hiddenMember.id}`)
      .set('Authorization', `Bearer ${serviceUser.token}`)
      .expect(200)

    assert.strictEqual(res.body.data.id, hiddenMember.id)
    assert.strictEqual(res.body.data.attributes.code, 'hidden-member')
  })

  test('GET /:code/members allows service read access for non-public members', async () => {
    await seedGroup({ tenantId: 'members-read-all-list', status: 'pending', access: 'private' })
    await seedMember({ tenantId: 'members-read-all-list', code: 'member-a', status: 'draft', access: 'private' })
    await seedMember({ tenantId: 'members-read-all-list', code: 'member-b', status: 'pending', access: 'group' })

    const serviceUser = await serviceAuth()
    const res = await request(app)
      .get('/members-read-all-list/members?filter[status]=draft,pending,active')
      .set('Authorization', `Bearer ${serviceUser.token}`)
      .expect(200)

    assert.strictEqual(res.body.data.length, 2)
    const codes = res.body.data.map((item: any) => item.attributes.code)
    assert.strictEqual(codes.includes('member-a'), true)
    assert.strictEqual(codes.includes('member-b'), true)
  })

  test('PATCH /:code/members/:member preserves omitted location and allows clearing it', async () => {
    await seedGroup({ tenantId: 'members-patch-owner', status: 'active', access: 'public' })
    const owner = await auth('member-patch-owner')
    const member = await seedMember({
      tenantId: 'members-patch-owner',
      code: 'patch-owner',
      status: 'draft',
      access: 'private',
      userId: owner.id,
      longitude: 2,
      latitude: 41,
    })

    const res = await request(app)
      .patch(`/members-patch-owner/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'Updated Member',
            description: 'Updated description',
          },
        },
      })
      .expect(200)

    assert.strictEqual(res.body.data.attributes.name, 'Updated Member')
    assert.strictEqual(res.body.data.attributes.description, 'Updated description')
    assert.deepStrictEqual(res.body.data.attributes.location.coordinates, [2, 41])

    const cleared = await request(app)
      .patch(`/members-patch-owner/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ data: { type: 'members', attributes: { location: null } } })
      .expect(200)

    assert.strictEqual(cleared.body.data.attributes.location, null)
    const stored = await tenantDb(prisma, 'members-patch-owner').member.findUniqueOrThrow({ where: { id: member.id } })
    assert.strictEqual(stored.latitude, null)
    assert.strictEqual(stored.longitude, null)
  })

  test('PATCH /:code/members/:member allows draft to pending by owner', async () => {
    await seedGroup({ tenantId: 'members-submit', status: 'active', access: 'public' })
    const owner = await auth('member-submit-owner')
    const member = await seedMember({
      tenantId: 'members-submit',
      code: 'submit-me',
      status: 'draft',
      userId: owner.id,
    })

    const res = await request(app)
      .patch(`/members-submit/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'pending',
          },
        },
      })
      .expect(200)

    assert.strictEqual(res.body.data.attributes.status, 'pending')
    const events = getNotificationsEvents() as any[]
    assert.strictEqual(events.length, 1)
    assert.strictEqual(events[0].data.attributes.name, 'MemberRequested')
    assert.strictEqual(events[0].data.attributes.code, 'members-submit')
    assert.strictEqual(typeof events[0].data.attributes.data.member, 'string')
  })

  test('PATCH /:code/members/:member allows pending to active by admin only', async () => {
    const currency = seedAccountingCurrency('members-approve')
    await seedGroup({
      tenantId: 'members-approve',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('member-approve-owner')
    const admin = await auth('seed-group-admin-members-approve')

    const member = await seedMember({
      tenantId: 'members-approve',
      code: 'approve-me',
      status: 'pending',
      userId: owner.id,
    })

    await request(app)
      .patch(`/members-approve/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'active',
          },
        },
      })
      .expect(403)

    const approved = await request(app)
      .patch(`/members-approve/members/${member.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'active',
          },
        },
      })
      .expect(200)

    assert.strictEqual(approved.body.data.attributes.status, 'active')
    assert.ok(approved.body.data.attributes.accountId)
    assert.strictEqual(approved.body.data.relationships.account.data.type, 'accounts')
    assert.strictEqual(approved.body.data.relationships.account.data.meta.external, true)
    const accountHref = accountingAccountHref(currency.code, approved.body.data.attributes.accountId)
    assert.strictEqual(approved.body.data.relationships.account.data.meta.href, accountHref)

    assert.deepStrictEqual(
      getAccountingRequestPaths(),
      [`GET /${currency.code}/accounts`, `POST /${currency.code}/accounts`],
    )
    assert.deepStrictEqual(getAuthTokenRequests(), [
      {
        clientId: 'komunitin-social',
        grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
        scope: Scope.AccountingRead,
        subjectToken: admin.token,
      },
      {
        clientId: 'komunitin-social',
        grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
        scope: Scope.AccountingWrite,
        subjectToken: admin.token,
      },
    ])
    const events = getNotificationsEvents() as any[]
    assert.strictEqual(events.length, 1)
    assert.strictEqual(events[0].data.attributes.name, 'MemberJoined')
    assert.strictEqual(events[0].data.attributes.code, 'members-approve')
  })

  test('PATCH /:code/members/:member lets superadmin create the Accounting account', async () => {
    const currency = seedAccountingCurrency('members-superadmin-approve')
    await seedGroup({
      tenantId: 'members-superadmin-approve',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('member-superadmin-approve-owner')
    const superadmin = await auth(
      'member-superadmin-approver',
      undefined,
      Scope.Superadmin,
    )
    const member = await seedMember({
      tenantId: 'members-superadmin-approve',
      code: 'members-superadmin-approve0001',
      status: 'pending',
      userId: owner.id,
    })

    const approved = await request(app)
      .patch(`/members-superadmin-approve/members/${member.id}`)
      .set('Authorization', `Bearer ${superadmin.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'active',
          },
        },
      })
      .expect(200)

    assert.strictEqual(approved.body.data.attributes.status, 'active')
    assert.ok(approved.body.data.attributes.accountId)
    assert.deepStrictEqual(getAuthTokenRequests(), [{
      clientId: 'komunitin-social',
      grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
      scope: Scope.Superadmin,
      subjectToken: superadmin.token,
    }])
    assert.deepStrictEqual(
      getAccountingRequestPaths(),
      [
        `GET /${currency.code}/accounts`,
        `POST /${currency.code}/accounts`,
      ],
    )
  })

  test('PATCH /:code/members/:member adopts existing accounting account by member code', async () => {
    const currency = seedAccountingCurrency('members-adopt')
    await seedGroup({
      tenantId: 'members-adopt',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })

    const owner = await auth('member-adopt-owner')
    const admin = await auth('seed-group-admin-members-adopt')
    const account = seedAccountingAccount(currency.code, 'adopt-me', [owner.id])

    const member = await seedMember({
      tenantId: 'members-adopt',
      code: 'adopt-me',
      status: 'pending',
      userId: owner.id,
    })

    const approved = await request(app)
      .patch(`/members-adopt/members/${member.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'active',
          },
        },
      })
      .expect(200)

    assert.strictEqual(approved.body.data.attributes.accountId, account.id)
    assert.strictEqual(approved.body.data.relationships.account.data.id, account.id)
    assert.strictEqual(approved.body.data.relationships.account.data.meta.href, account.href)
    assert.deepStrictEqual(
      getAccountingRequestPaths(),
      [`GET /${currency.code}/accounts`],
    )
  })

  test('PATCH /:code/members/:member allows member admin to disable and reactivate with accounting sync', async () => {
    const currency = seedAccountingCurrency('members-toggle')
    await seedGroup({
      tenantId: 'members-toggle',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })

    const owner = await auth('member-toggle-owner')
    const account = seedAccountingAccount(currency.code, 'toggle-me', [owner.id])
    const member = await seedMember({
      tenantId: 'members-toggle',
      code: 'toggle-me',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    const disabled = await request(app)
      .patch(`/members-toggle/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'disabled',
          },
        },
      })
      .expect(200)

    assert.strictEqual(disabled.body.data.attributes.status, 'disabled')

    const reactivated = await request(app)
      .patch(`/members-toggle/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'active',
          },
        },
      })
      .expect(200)

    assert.strictEqual(reactivated.body.data.attributes.status, 'active')
    assert.deepStrictEqual(
      getAccountingRequestPaths(),
      [
        `GET /${currency.code}/accounts/${account.id}`,
        `PATCH /${currency.code}/accounts/${account.id}`,
        `GET /${currency.code}/accounts/${account.id}`,
        `PATCH /${currency.code}/accounts/${account.id}`,
      ],
    )
    assert.strictEqual(getNotificationsEvents().length, 0)
  })

  test('PATCH /:code/members/:member keeps Social unchanged when Accounting fails and succeeds on retry', async () => {
    const currency = seedAccountingCurrency('members-toggle-retry')
    await seedGroup({
      tenantId: 'members-toggle-retry',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })

    const owner = await auth('member-toggle-retry-owner')
    const account = seedAccountingAccount(currency.code, 'toggle-retry', [owner.id])
    const member = await seedMember({
      tenantId: 'members-toggle-retry',
      code: 'toggle-retry',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    setAccountingAccountPatchStatus(503)
    const failed = await request(app)
      .patch(`/members-toggle-retry/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: { status: 'disabled' },
        },
      })
      .expect(500)

    assert.strictEqual(failed.body.errors[0].detail, 'Mock accounting account update failure')
    const db = tenantDb(prisma, 'members-toggle-retry')
    const unchanged = await db.member.findUnique({ where: { id: member.id } })
    assert.strictEqual(unchanged?.status, 'active')
    assert.strictEqual(account.status, 'active')

    setAccountingAccountPatchStatus(200)
    const retried = await request(app)
      .patch(`/members-toggle-retry/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: { status: 'disabled' },
        },
      })
      .expect(200)

    assert.strictEqual(retried.body.data.attributes.status, 'disabled')
    assert.strictEqual(account.status, 'disabled')
    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${account.id}`,
      `PATCH /${currency.code}/accounts/${account.id}`,
      `GET /${currency.code}/accounts/${account.id}`,
      `PATCH /${currency.code}/accounts/${account.id}`,
    ])
  })

  test('PATCH /:code/members/:member recovers an interrupted status transition without a duplicate Accounting update', async () => {
    const currency = seedAccountingCurrency('members-toggle-interrupted')
    await seedGroup({
      tenantId: 'members-toggle-interrupted',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })

    const owner = await auth('member-toggle-interrupted-owner')
    const account = seedAccountingAccount(
      currency.code,
      'toggle-interrupted',
      [owner.id],
      undefined,
      'disabled',
    )
    const member = await seedMember({
      tenantId: 'members-toggle-interrupted',
      code: 'toggle-interrupted',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    const recovered = await request(app)
      .patch(`/members-toggle-interrupted/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: { status: 'disabled' },
        },
      })
      .expect(200)

    assert.strictEqual(recovered.body.data.attributes.status, 'disabled')
    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${account.id}`,
    ])
  })

  test('PATCH /:code/members/:member allows suspend and resume only by group admin', async () => {
    const currency = seedAccountingCurrency('members-suspend')
    await seedGroup({
      tenantId: 'members-suspend',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })

    const owner = await auth('members-suspend-owner')
    const admin = await auth('seed-group-admin-members-suspend')
    const account = seedAccountingAccount(currency.code, 'suspend-me', [owner.id])
    const member = await seedMember({
      tenantId: 'members-suspend',
      code: 'suspend-me',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    await request(app)
      .patch(`/members-suspend/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'suspended',
          },
        },
      })
      .expect(403)

    const suspended = await request(app)
      .patch(`/members-suspend/members/${member.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'suspended',
          },
        },
      })
      .expect(200)

    assert.strictEqual(suspended.body.data.attributes.status, 'suspended')

    const resumed = await request(app)
      .patch(`/members-suspend/members/${member.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            status: 'active',
          },
        },
      })
      .expect(200)

    assert.strictEqual(resumed.body.data.attributes.status, 'active')
    assert.deepStrictEqual(
      getAccountingRequestPaths(),
      [
        `GET /${currency.code}/accounts/${account.id}`,
        `PATCH /${currency.code}/accounts/${account.id}`,
        `GET /${currency.code}/accounts/${account.id}`,
        `PATCH /${currency.code}/accounts/${account.id}`,
      ],
    )
  })

  test('requesting deletion requires ownership and emits only user and member IDs without changing the member or balance', async () => {
    const owner = await auth('request-deletion-owner')
    const admin = await auth('request-deletion-admin')
    const outsider = await auth('request-deletion-outsider')
    const currency = seedAccountingCurrency('request-deletion')
    await seedGroup({ tenantId: currency.code, currencyId: currency.id, status: 'active' })
    await seedGroupAdmin({ tenantId: currency.code, userId: admin.id })
    const account = seedAccountingAccount(currency.code, 'owner', [owner.id])
    account.balance = 50
    const member = await seedMember({
      tenantId: currency.code, userId: owner.id, accountId: account.id, name: 'My member',
    })
    await seedUser({ id: owner.id, email: owner.email })
    const url = `/${currency.code}/members/${member.id}/request-deletion`
    const send = (token = owner.token) => request(app).post(url)
      .set('Authorization', `Bearer ${token}`)

    await request(app).post(url).expect(401)
    await send(outsider.token).expect(403)
    await send(admin.token).expect(403)
    await send().expect(204)
    const event = getNotificationsEvents()[0] as any
    assert.strictEqual(event.data.attributes.source, 'social')
    assert.strictEqual(event.data.attributes.name, 'MemberDeletionRequested')
    assert.strictEqual(event.data.attributes.code, currency.code)
    assert.deepStrictEqual(event.data.attributes.data, {
      user: owner.id, memberId: member.id,
    })
    assert.strictEqual(event.data.relationships.user.data.id, owner.id)
    assert.strictEqual(account.balance, 50)
    assert.strictEqual((await tenantDb(prisma, currency.code).member.findUniqueOrThrow({ where: { id: member.id } })).deleted, null)
    assert.deepStrictEqual(getIdentityDeleteRequests(), [])
    assert.deepStrictEqual(getAccountingRequestPaths(), [])

    setNotificationsEventStatus(500)
    await send().expect(500)
  })

  test('DELETE /:code/members/:member confirms deletion without login after accounting delete', async () => {
    const currency = seedAccountingCurrency('members-delete')
    await seedGroup({
      tenantId: 'members-delete',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-owner')
    const account = seedAccountingAccount(currency.code, 'delete-me', [owner.id])
    const member = await seedMember({
      tenantId: 'members-delete',
      code: 'delete-me',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    await request(app)
      .delete(`/members-delete/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } })
      .expect(204)

    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${account.id}`,
      `DELETE /${currency.code}/accounts/${account.id}`,
    ])

    await request(app)
      .get(`/members-delete/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(404)

    const list = await request(app)
      .get('/members-delete/members?filter[status]=active')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200)

    assert.strictEqual(list.body.data.length, 0)

    const db = tenantDb(prisma, 'members-delete')
    const deleted = await db.member.findUnique({ where: { id: member.id } })
    assert.ok(deleted?.deleted)
    assert.strictEqual(deleted?.status, 'active')
  })

  test('email confirmation binds the member and owner before deleting', async () => {
    const currency = seedAccountingCurrency('confirm-deletion')
    await seedGroup({ tenantId: currency.code, status: 'active', access: 'private', currencyId: currency.id })
    const owner = await auth('confirm-deletion-owner')
    await seedGroup({ tenantId: 'remaining-membership', status: 'active' })
    await seedMember({ tenantId: 'remaining-membership', userId: owner.id })
    const other = await auth('confirm-deletion-other')
    const account = seedAccountingAccount(currency.code, 'owner', [owner.id], undefined, 'active', 0)
    const member = await seedMember({ tenantId: currency.code, userId: owner.id, accountId: account.id })
    const path = `/${currency.code}/members/${member.id}`
    const token = memberDeletionToken(owner.id, member.id)

    await request(app).delete(path).expect(401)
    await request(app).delete(path).send({ meta: { token: '' } }).expect(401)
    await request(app).delete(path).send({ meta: { token: 123 } }).expect(401)
    await request(app).delete(path).set('Authorization', 'Bearer invalid-token')
      .send({ meta: { token } }).expect(401)
    await request(app).delete(path).set('Authorization', `Bearer ${owner.token}`).expect(403)
    for (const invalid of [
      'invalid-token',
      memberDeletionToken(owner.id, toUuid('another-member')),
    ]) {
      await request(app).delete(path).send({ meta: { token: invalid } }).expect(400)
    }
    await request(app).delete(`/remaining-membership/members/${member.id}`)
      .send({ meta: { token } }).expect(404)
    await request(app).delete(path).send({ meta: {
      token: memberDeletionToken(other.id, member.id),
    } }).expect(403)
    assert.deepStrictEqual(getAccountingRequestPaths(), [])
    assert.strictEqual(account.balance, 0)

    await request(app).delete(path).send({ meta: { token } }).expect(204)
    assert.strictEqual(account.balance, 0)
    assert.strictEqual(account.status, 'deleted')
    await request(app).delete(path).send({ meta: { token } }).expect(204)
  })

  test('confirmed draft deletion rejects an unrelated account with the same code', async () => {
    const currency = seedAccountingCurrency('draft-deletion')
    await seedGroup({ tenantId: currency.code, status: 'active', currencyId: currency.id })
    const owner = await auth('draft-deletion-owner')
    const other = await auth('draft-deletion-other')
    const account = seedAccountingAccount(currency.code, 'shared-code', [other.id], undefined, 'active', 0)
    const member = await seedMember({
      tenantId: currency.code, code: account.code, status: 'draft', userId: owner.id,
    })

    await request(app).delete(`/${currency.code}/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } }).expect(403)

    assert.strictEqual(account.status, 'active')
    assert.deepStrictEqual(getAccountingRequestPaths(), [`GET /${currency.code}/accounts`])
  })

  test('DELETE /:code/members/:member allows group admin to delete another member', async () => {
    const currency = seedAccountingCurrency('members-delete-admin')
    await seedGroup({
      tenantId: 'members-delete-admin',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-admin-owner')
    const admin = await auth('members-delete-admin-admin')
    await seedGroupAdmin({ tenantId: 'members-delete-admin', userId: admin.id })
    const account = seedAccountingAccount(currency.code, 'delete-by-admin', [owner.id])
    const member = await seedMember({
      tenantId: 'members-delete-admin',
      code: 'delete-by-admin',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    const readOnlyToken = await signJwt(admin.id, admin.email, Scope.SocialRead, { includeDefaultScopes: false })
    await request(app)
      .delete(`/members-delete-admin/members/${member.id}`)
      .set('Authorization', `Bearer ${readOnlyToken}`)
      .expect(403)
    assert.deepStrictEqual(getAccountingRequestPaths(), [])

    await request(app)
      .delete(`/members-delete-admin/members/${member.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(204)

    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${account.id}`,
      `DELETE /${currency.code}/accounts/${account.id}`,
    ])
  })

  test('DELETE /:code/members/:member forbids non-writer before accounting delete', async () => {
    const currency = seedAccountingCurrency('members-delete-deny')
    await seedGroup({
      tenantId: 'members-delete-deny',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-deny-owner')
    const outsider = await auth('members-delete-deny-outsider')
    const account = seedAccountingAccount(currency.code, 'delete-denied', [owner.id])
    const member = await seedMember({
      tenantId: 'members-delete-deny',
      code: 'delete-denied',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    await request(app)
      .delete(`/members-delete-deny/members/${member.id}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(403)

    assert.deepStrictEqual(getAccountingRequestPaths(), [])
  })

  test('DELETE /:code/members/:member skips accounting delete when member has no accounting account', async () => {
    await seedGroup({ tenantId: 'members-delete-no-account', status: 'active', access: 'public' })
    const owner = await auth('members-delete-no-account-owner')
    const member = await seedMember({
      tenantId: 'members-delete-no-account',
      status: 'active',
      userId: owner.id,
    })

    await request(app)
      .delete(`/members-delete-no-account/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } })
      .expect(204)

    assert.deepStrictEqual(getAccountingRequestPaths(), [
      'GET /members-delete-no-account/accounts',
    ])

    const db = tenantDb(prisma, 'members-delete-no-account')
    const deleted = await db.member.findUnique({ where: { id: member.id } })
    assert.ok(deleted?.deleted)
  })

  test('DELETE /:code/members/:member deletes accounting account found by member code', async () => {
    const currency = seedAccountingCurrency('members-delete-account-by-code')
    await seedGroup({
      tenantId: 'members-delete-account-by-code',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-account-by-code-owner')
    const account = seedAccountingAccount(currency.code, 'delete-by-code', [toUuid('additional-account-owner'), owner.id])
    const member = await seedMember({
      tenantId: 'members-delete-account-by-code',
      code: 'delete-by-code',
      status: 'active',
      userId: owner.id,
    })

    await request(app)
      .delete(`/members-delete-account-by-code/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } })
      .expect(204)

    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts`,
      `DELETE /${currency.code}/accounts/${account.id}`,
    ])

    const db = tenantDb(prisma, 'members-delete-account-by-code')
    const deleted = await db.member.findUnique({ where: { id: member.id } })
    assert.ok(deleted?.deleted)
  })

  test('DELETE /:code/members/:member keeps the member when Accounting rejects a nonzero balance', async () => {
    const currency = seedAccountingCurrency('members-delete-accounting-400')
    await seedGroup({
      tenantId: 'members-delete-accounting-400',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-accounting-400-owner')
    const account = seedAccountingAccount(currency.code, 'delete-balance', [owner.id])
    account.balance = 10
    const member = await seedMember({
      tenantId: 'members-delete-accounting-400',
      code: 'delete-balance',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    const res = await request(app)
      .delete(`/members-delete-accounting-400/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } })
      .expect(500)

    assert.strictEqual(res.body.errors[0].code, 'InternalError')
    assert.strictEqual(res.body.errors[0].detail, 'Account balance must be zero to delete account')
    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${account.id}`,
      `DELETE /${currency.code}/accounts/${account.id}`,
    ])

    const db = tenantDb(prisma, 'members-delete-accounting-400')
    const notDeleted = await db.member.findUnique({ where: { id: member.id } })
    assert.strictEqual(notDeleted?.deleted, null)

    await request(app)
      .get(`/members-delete-accounting-400/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200)
  })

  test('DELETE /:code/members/:member can retry the same confirmation after accounting delete fails', async () => {
    const currency = seedAccountingCurrency('members-delete-accounting-500')
    await seedGroup({
      tenantId: 'members-delete-accounting-500',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-accounting-500-owner')
    const account = seedAccountingAccount(currency.code, 'delete-failure', [owner.id])
    const member = await seedMember({
      tenantId: 'members-delete-accounting-500',
      code: 'delete-failure',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })
    setAccountingAccountDeleteStatus(400, 'Mock accounting delete failure')
    const token = memberDeletionToken(owner.id, member.id)

    const res = await request(app)
      .delete(`/members-delete-accounting-500/members/${member.id}`)
      .send({ meta: { token } })
      .expect(500)

    assert.strictEqual(res.body.errors[0].code, 'InternalError')
    assert.strictEqual(res.body.errors[0].detail, 'Mock accounting delete failure')
    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${account.id}`,
      `DELETE /${currency.code}/accounts/${account.id}`,
    ])

    const db = tenantDb(prisma, 'members-delete-accounting-500')
    const notDeleted = await db.member.findUnique({ where: { id: member.id } })
    assert.strictEqual(notDeleted?.deleted, null)

    setAccountingAccountDeleteStatus(204)
    await request(app).delete(`/members-delete-accounting-500/members/${member.id}`)
      .send({ meta: { token } }).expect(204)
    assert.strictEqual(account.status, 'deleted')
    const deleted = await db.member.findUniqueOrThrow({ where: { id: member.id } })
    assert.ok(deleted.deleted)
  })

  test('DELETE /:code/members/:member treats missing accounting account as deleted', async () => {
    const currency = seedAccountingCurrency('members-delete-accounting-404')
    await seedGroup({
      tenantId: 'members-delete-accounting-404',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-accounting-404-owner')
    const member = await seedMember({
      tenantId: 'members-delete-accounting-404',
      code: 'delete-missing-account',
      status: 'active',
      userId: owner.id,
      accountId: toUuid('members-delete-accounting-404-missing'),
    })

    await request(app)
      .delete(`/members-delete-accounting-404/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } })
      .expect(204)

    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${member.accountId}`,
    ])

    const db = tenantDb(prisma, 'members-delete-accounting-404')
    const deleted = await db.member.findUnique({ where: { id: member.id } })
    assert.ok(deleted?.deleted)
  })

  test('DELETE /:code/members/:member treats already deleted accounting account as deleted', async () => {
    const currency = seedAccountingCurrency('members-delete-account-deleted')
    await seedGroup({
      tenantId: 'members-delete-account-deleted',
      status: 'active',
      access: 'public',
      currencyId: currency.id,
    })
    const owner = await auth('members-delete-account-deleted-owner')
    const account = seedAccountingAccount(currency.code, 'delete-already-deleted', [owner.id])
    account.status = 'deleted'
    const member = await seedMember({
      tenantId: 'members-delete-account-deleted',
      code: 'delete-already-deleted',
      status: 'active',
      userId: owner.id,
      accountId: account.id,
    })

    await request(app)
      .delete(`/members-delete-account-deleted/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } })
      .expect(204)

    assert.deepStrictEqual(getAccountingRequestPaths(), [
      `GET /${currency.code}/accounts/${member.accountId}`,
    ])

    const db = tenantDb(prisma, 'members-delete-account-deleted')
    const deleted = await db.member.findUnique({ where: { id: member.id } })
    assert.ok(deleted?.deleted)
  })

  test('DELETE /:code/members/:member hides member posts without soft-deleting posts', async () => {
    await seedGroup({ tenantId: 'members-delete-posts', status: 'active', access: 'public' })
    const owner = await auth('members-delete-posts-owner')
    const member = await seedMember({
      tenantId: 'members-delete-posts',
      status: 'active',
      access: 'public',
      userId: owner.id,
    })
    const post = await seedPost({
      tenantId: 'members-delete-posts',
      memberId: member.id,
      type: 'offers',
      status: 'published',
      access: 'public',
    })

    await request(app)
      .get(`/members-delete-posts/posts/${post.id}`)
      .expect(200)

    await request(app)
      .delete(`/members-delete-posts/members/${member.id}`)
      .send({ meta: { token: memberDeletionToken(owner.id, member.id) } })
      .expect(204)

    await request(app)
      .get(`/members-delete-posts/posts/${post.id}`)
      .expect(404)

    const list = await request(app)
      .get('/members-delete-posts/posts')
      .expect(200)

    assert.strictEqual(list.body.data.length, 0)

    const db = tenantDb(prisma, 'members-delete-posts')
    const unchangedPost = await db.post.findUnique({ where: { id: post.id } })
    assert.strictEqual(unchangedPost?.deleted, null)
  })

  test('deletes only identities whose last membership is removed, across tenants and shared memberships', async () => {
    const owner = await auth('delete-last-owner')
    const shared = await auth('delete-shared-owner')
    const admin = await auth('delete-last-admin')
    await seedGroup({ tenantId: 'delete-last', status: 'active', access: 'private' })
    await seedGroup({ tenantId: 'delete-other', status: 'active', access: 'private' })
    await seedGroupAdmin({ tenantId: 'delete-last', userId: admin.id })
    const member = await seedMember({ tenantId: 'delete-last', userId: owner.id })
    const identity = await request(app).get(`/users/${owner.id}`)
      .set('Authorization', `Bearer ${owner.token}`).expect(200)
    await seedMemberUser({ tenantId: 'delete-last', memberId: member.id, userId: shared.id })
    // Even a draft membership in another community keeps the identity alive.
    const other = await seedMember({ tenantId: 'delete-other', userId: shared.id, status: 'draft' })
    await request(app).delete(`/delete-last/members/${member.id}`)
      .set('Authorization', `Bearer ${admin.token}`).expect(204)
    assert.deepStrictEqual(getIdentityDeleteRequests(), [owner.id])
    await request(app).get(`/delete-other/members/${other.id}`)
      .set('Authorization', `Bearer ${shared.token}`).expect(200)
    await request(app).delete(`/delete-other/members/${other.id}`)
      .send({ meta: { token: memberDeletionToken(shared.id, other.id) } }).expect(204)
    assert.deepStrictEqual(getIdentityDeleteRequests(), [owner.id, shared.id])
    const replacement = await auth('replacement-identity')
    await request(app).post('/users')
      .set('Authorization', `Bearer ${replacement.token}`)
      .send({ data: { type: 'users', attributes: { email: identity.body.data.attributes.email } } })
      .expect(200)
  })

  test('an owner can retry identity cleanup after deleting their last private-community membership', async () => {
    const owner = await auth('retry-delete-owner')
    const outsider = await auth('retry-delete-outsider')
    await seedGroup({ tenantId: 'retry-delete', status: 'active', access: 'private' })
    const member = await seedMember({ tenantId: 'retry-delete', userId: owner.id })
    const remove = (token: string) => request(app).delete(`/retry-delete/members/${member.id}`)
      .set('Authorization', `Bearer ${token}`)
    setIdentityDeleteStatus(503)
    const token = memberDeletionToken(owner.id, member.id)
    await request(app).delete(`/retry-delete/members/${member.id}`)
      .send({ meta: { token } }).expect(500)
    const projection = await privilegedDb(prisma).user.findUniqueOrThrow({ where: { id: owner.id } })
    assert.strictEqual(projection.email, `${owner.id}@deleted.invalid`)
    assert.strictEqual(projection.name, null)
    assert.strictEqual(projection.language, null)
    await request(app).get(`/retry-delete/members/${member.id}`)
      .set('Authorization', `Bearer ${owner.token}`).expect(403)
    const accountingRequests = getAccountingRequestPaths().length
    await remove(outsider.token).expect(403)
    setIdentityDeleteStatus(204)
    await request(app).delete(`/retry-delete/members/${member.id}`)
      .send({ meta: { token } }).expect(204)
    assert.deepStrictEqual(getIdentityDeleteRequests(), [owner.id, owner.id])
    assert.strictEqual(getAccountingRequestPaths().length, accountingRequests)
  })

  test('PATCH /:code/members/:member denies non-member and non-admin', async () => {
    await seedGroup({ tenantId: 'members-patch-deny', status: 'active', access: 'public' })
    const owner = await auth('member-patch-owner-deny')
    const outsider = await auth('member-patch-outsider-deny')

    const member = await seedMember({
      tenantId: 'members-patch-deny',
      code: 'deny-me',
      status: 'draft',
      userId: owner.id,
    })

    await request(app)
      .patch(`/members-patch-deny/members/${member.id}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'Should Fail',
          },
        },
      })
      .expect(403)
  })

  test('GET /:code/members supports filtering and sorting', async () => {
    await seedGroup({ tenantId: 'members-query', status: 'active', access: 'public' })
    const admin = await auth('members-query-admin')
    await seedGroupAdmin({ tenantId: 'members-query', userId: admin.id })

    await seedMember({ tenantId: 'members-query', code: 'a', name: 'Alpha', status: 'active', access: 'public' })
    await seedMember({ tenantId: 'members-query', code: 'b', name: 'Beta', status: 'pending', access: 'private' })
    await seedMember({ tenantId: 'members-query', code: 'c', name: 'Gamma', status: 'draft', access: 'private' })

    const res = await request(app)
      .get('/members-query/members?sort=name&filter[status]=pending')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    assert.strictEqual(res.body.data.length, 1)
    assert.strictEqual(res.body.data[0].attributes.code, 'b')
  })

  test('GET /:code/members combines created comparison with status filtering', async () => {
    await seedGroup({ tenantId: 'members-created-comparison', status: 'active', access: 'public' })
    const admin = await auth('members-created-comparison-admin')
    await seedGroupAdmin({ tenantId: 'members-created-comparison', userId: admin.id })

    await seedMember({ tenantId: 'members-created-comparison', code: 'old-active', status: 'active', access: 'public', created: new Date('2026-01-01T00:00:00Z') })
    await seedMember({ tenantId: 'members-created-comparison', code: 'new-active', status: 'active', access: 'public', created: new Date('2026-01-03T00:00:00Z') })
    await seedMember({ tenantId: 'members-created-comparison', code: 'new-pending', status: 'pending', access: 'private', created: new Date('2026-01-03T00:00:00Z') })

    const res = await request(app)
      .get('/members-created-comparison/members?filter[status]=active&filter[created][gt]=2026-01-02T00:00:00Z')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    assert.deepStrictEqual(
      res.body.data.map((member: any) => member.attributes.code),
      ['new-active'],
    )
    assert.strictEqual(res.body.meta.count, 1)
  })

  test('GET /:code/members supports admin status/search/sort/page query', async () => {
    await seedGroup({ tenantId: 'members-admin-search-query', status: 'active', access: 'public' })
    const admin = await auth('members-admin-search-query-admin')
    await seedGroupAdmin({ tenantId: 'members-admin-search-query', userId: admin.id })

    await seedMember({ tenantId: 'members-admin-search-query', code: 'disabled-needle', name: 'Alpha Needle', status: 'disabled', access: 'private' })
    await seedMember({ tenantId: 'members-admin-search-query', code: 'suspended-needle', name: 'Bravo Needle', status: 'suspended', access: 'private' })
    await seedMember({ tenantId: 'members-admin-search-query', code: 'active-needle', name: 'Charlie Needle', status: 'active', access: 'private' })
    await seedMember({ tenantId: 'members-admin-search-query', code: 'active-other', name: 'Delta Other', status: 'active', access: 'private' })

    const res = await request(app)
      .get('/members-admin-search-query/members?filter[status]=active,disabled,suspended&sort=name&filter[search]=needle&page[size]=2')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    assert.deepStrictEqual(
      res.body.data.map((member: any) => member.attributes.code),
      ['disabled-needle', 'suspended-needle'],
    )
  })

  test('GET /:code/members supports admin account/status/page query', async () => {
    const accountOne = toUuid('members-admin-account-query-one')
    const accountTwo = toUuid('members-admin-account-query-two')
    const accountThree = toUuid('members-admin-account-query-three')
    await seedGroup({ tenantId: 'members-admin-account-query', status: 'active', access: 'public' })
    const admin = await auth('members-admin-account-query-admin')
    await seedGroupAdmin({ tenantId: 'members-admin-account-query', userId: admin.id })

    await seedMember({ tenantId: 'members-admin-account-query', code: 'active-account', status: 'active', access: 'private', accountId: accountOne })
    await seedMember({ tenantId: 'members-admin-account-query', code: 'disabled-account', status: 'disabled', access: 'private', accountId: accountTwo })
    await seedMember({ tenantId: 'members-admin-account-query', code: 'pending-account', status: 'pending', access: 'private', accountId: accountThree })

    const res = await request(app)
      .get(`/members-admin-account-query/members?filter[account]=${accountOne},${accountTwo}&filter[status]=active,disabled,suspended&page[size]=5`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)

    assert.deepStrictEqual(
      res.body.data.map((member: any) => member.attributes.code).sort(),
      ['active-account', 'disabled-account'],
    )
  })

  test('member search finds the account by number or full code ahead of similar codes', async () => {
    const tenantId = 'ABCD'
    await seedGroup({ tenantId })
    await seedMember({ tenantId, code: 'ABCD0041', accountId: 'other' })
    const member = await seedMember({ tenantId, code: 'ABCD0042', accountId: 'target' })

    for (const search of ['42', '0042', 'ABCD0042']) {
      const res = await request(app)
        .get('/ABCD/members?include=account&page[size]=1')
        .query({ 'filter[search]': search })
        .expect(200)

      assert.strictEqual(res.body.data[0]?.relationships.account.data.id, member.accountId, search)
    }
  })

  test('member search finds an accented name with or without the accent', async () => {
    const tenantId = 'members-accents'
    await seedGroup({ tenantId })
    const member = await seedMember({ tenantId, name: 'Màrcia Serra' })
    await seedMember({ tenantId, name: 'Anna Serra' })

    for (const search of ['Màrcia', 'Marcia', 'àr']) {
      const res = await request(app)
        .get(`/${tenantId}/members`)
        .query({ 'filter[search]': search })
        .expect(200)

      assert.strictEqual(res.body.data.length, 1, search)
      assert.strictEqual(res.body.data[0].id, member.id, search)
    }
  })

  test('anonymous member search matches name and code but not hidden email', async () => {
    await seedGroup({ tenantId: 'members-search', status: 'active', access: 'public' })
    await seedMember({
      tenantId: 'members-search',
      code: 'ABCD0001',
      name: 'Alpha Person',
      status: 'active',
      access: 'group',
      contacts: [{ type: 'email', value: 'confidential@hidden.invalid' }],
    })
    await seedMember({
      tenantId: 'members-search',
      code: 'bravo-code',
      name: 'Bravo Person',
      status: 'active',
      access: 'public',
    })

    for (const search of ['alpha', 'ABCD0001']) {
      const res = await request(app)
        .get(`/members-search/members?filter[search]=${search}`)
        .expect(200)

      assert.strictEqual(res.body.data.length, 1)
      assert.strictEqual(res.body.data[0].attributes.code, 'ABCD0001')
      assert.strictEqual(res.body.data[0].attributes.contacts, undefined)
    }

    const byEmail = await request(app)
      .get('/members-search/members?filter[search]=confidential%40hidden.invalid')
      .expect(200)
    assert.deepStrictEqual(byEmail.body.data, [])
    assert.strictEqual(byEmail.body.meta.count, 0)
  })

  test('GET /:code/members paginates after visibility filtering', async () => {
    await seedGroup({ tenantId: 'members-page', status: 'active', access: 'public' })
    await seedMember({ tenantId: 'members-page', code: 'hidden', name: 'Alpha', status: 'draft', access: 'public' })
    await seedMember({ tenantId: 'members-page', code: 'visible', name: 'Bravo', status: 'active', access: 'public' })
    await seedMember({ tenantId: 'members-page', code: 'also-visible', name: 'Charlie', status: 'active', access: 'public' })

    const res = await request(app)
      .get('/members-page/members?sort=name&page[size]=1')
      .expect(200)

    assert.strictEqual(res.body.data.length, 1)
    assert.strictEqual(res.body.data[0].attributes.code, 'visible')
    const next = new URL(res.body.links.next)
    assert.strictEqual(next.pathname, '/members-page/members')
    assert.strictEqual(next.searchParams.get('sort'), 'name')
    const secondPage = await request(app).get(next.pathname + next.search).expect(200)
    assert.strictEqual(secondPage.body.data[0].attributes.code, 'also-visible')
    assert.strictEqual(secondPage.body.links.next, null)
  })

  test('GET /:code/members sorts by distance with null locations last', async () => {
    await seedGroup({ tenantId: 'members-distance', status: 'active', access: 'public' })
    const user = await auth('members-distance-user')
    await seedMember({
      tenantId: 'members-distance',
      code: 'near',
      userId: user.id,
      status: 'active',
      access: 'public',
      longitude: 120,
      latitude: 45,
    })
    await seedMember({
      tenantId: 'members-distance',
      code: 'far',
      status: 'active',
      access: 'public',
      longitude: 10,
      latitude: 20,
    })
    await seedMember({
      tenantId: 'members-distance',
      code: 'no-location',
      status: 'active',
      access: 'public',
    })

    const res = await request(app)
      .get('/members-distance/members?near=121,45&sort=distance')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200)

    assert.deepStrictEqual(
      res.body.data.map((member: any) => member.attributes.code),
      ['near', 'far', 'no-location'],
    )
  })

  test('PATCH /:code/members/:member returns 404 for unknown id', async () => {
    await seedGroup({ tenantId: 'members-missing', status: 'active', access: 'public' })
    const admin = await auth('members-missing-admin')
    await seedGroupAdmin({ tenantId: 'members-missing', userId: admin.id })
    const missingMemberId = toUuid('members-missing-id')

    await request(app)
      .patch(`/members-missing/members/${missingMemberId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'X',
          },
        },
      })
      .expect(404)
  })

  test('GET /:code/members/:member allows linked secondary member user', async () => {
    await seedGroup({ tenantId: 'members-linked-user', status: 'active', access: 'public' })
    const owner = await auth('members-linked-owner')
    const second = await auth('members-linked-second')
    const outsider = await auth('members-linked-outsider')

    const member = await seedMember({
      tenantId: 'members-linked-user',
      code: 'shared-member',
      status: 'draft',
      access: 'private',
      userId: owner.id,
    })

    await seedMemberUser({
      tenantId: 'members-linked-user',
      memberId: member.id,
      userId: second.id,
    })

    await request(app)
      .get(`/members-linked-user/members/${member.id}`)
      .set('Authorization', `Bearer ${second.token}`)
      .expect(200)

    await request(app)
      .get(`/members-linked-user/members/${member.id}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(403)
  })

  test('GET /:code/members/:member?include=group includes group data', async () => {
    await seedGroup({ tenantId: 'members-include-group', name: 'Included Group', status: 'active', access: 'public' })
    const member = await seedMember({
      tenantId: 'members-include-group',
      code: 'member-with-group',
      status: 'active',
      access: 'public',
    })

    const res = await request(app)
      .get(`/members-include-group/members/${member.id}?include=group`)
      .expect(200)

    assert.strictEqual(res.body.data.attributes.code, 'member-with-group')
    assert.strictEqual(res.body.included.length, 1)
    assert.strictEqual(res.body.included[0].type, 'groups')
    assert.strictEqual(res.body.included[0].attributes.code, 'members-include-group')
  })

  test('GET /:code/members?filter[code]=x&include=group returns filtered member with group included', async () => {
    await seedGroup({ tenantId: 'members-filter-include', name: 'Filter Include Group', status: 'active', access: 'public' })
    await seedMember({tenantId: 'members-filter-include', code: 'match', status: 'active', access: 'public' })
    await seedMember({tenantId: 'members-filter-include', code: 'other', status: 'active', access: 'public' })

    const res = await request(app)
      .get('/members-filter-include/members?filter[code]=match&include=group')
      .expect(200)

    assert.strictEqual(res.body.data.length, 1)
    assert.strictEqual(res.body.data[0].attributes.code, 'match')
    assert.strictEqual(res.body.included.length, 1)
    assert.strictEqual(res.body.included[0].type, 'groups')
    assert.strictEqual(res.body.included[0].attributes.code, 'members-filter-include')
  })

  test('POST, PATCH and DELETE /:code/members sync member image files by URL', async () => {
    await seedGroup({ tenantId: 'members-files', status: 'active', access: 'public' })
    const user = await auth('members-files-user')
    await seedGroupAdmin({ tenantId: 'members-files', userId: user.id })

    const firstUpload = await request(app)
      .post('/members-files/files/upload')
      .set('Authorization', `Bearer ${user.token}`)
      .field('resourceType', 'members')
      .attach('file', tinyPng, { filename: 'member-one.png', contentType: 'image/png' })
      .expect(201)

    const secondUpload = await request(app)
      .post('/members-files/files/upload')
      .set('Authorization', `Bearer ${user.token}`)
      .field('resourceType', 'members')
      .attach('file', tinyPng, { filename: 'member-two.png', contentType: 'image/png' })
      .expect(201)

    const firstUrl = firstUpload.body.data.attributes.url
    const secondUrl = secondUpload.body.data.attributes.url
    const db = tenantDb(prisma, 'members-files')

    const created = await request(app)
      .post('/members-files/members')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            name: 'Member With Image',
            image: { url: firstUrl, alt: 'Avatar one' },
          },
        },
      })
      .expect(201)

    const memberId = created.body.data.id

    let files = await db.file.findMany({
      where: { url: { in: [firstUrl, secondUrl] } },
    })
    let fileByUrl = new Map(files.map((file) => [file.url, file]))
    assert.strictEqual(fileByUrl.get(firstUrl)?.resourceId, memberId)
    assert.strictEqual(fileByUrl.get(secondUrl)?.resourceId, null)

    const updated = await request(app)
      .patch(`/members-files/members/${memberId}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            image: { url: secondUrl, alt: 'Avatar two' },
          },
        },
      })
      .expect(200)

    assert.strictEqual(updated.body.data.attributes.image.url, secondUrl)

    files = await db.file.findMany({
      where: { url: { in: [firstUrl, secondUrl] } },
    })
    fileByUrl = new Map(files.map((file) => [file.url, file]))
    assert.strictEqual(fileByUrl.get(firstUrl)?.resourceId, null)
    assert.strictEqual(fileByUrl.get(secondUrl)?.resourceId, memberId)

    const cleared = await request(app)
      .patch(`/members-files/members/${memberId}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            image: null,
          },
        },
      })
      .expect(200)

    assert.strictEqual(cleared.body.data.attributes.image, null)

    files = await db.file.findMany({
      where: { url: { in: [firstUrl, secondUrl] } },
    })
    fileByUrl = new Map(files.map((file) => [file.url, file]))
    assert.strictEqual(fileByUrl.get(secondUrl)?.resourceId, null)

    await request(app)
      .patch(`/members-files/members/${memberId}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        data: {
          type: 'members',
          attributes: {
            image: { url: secondUrl, alt: 'Image to unlink on delete' },
          },
        },
      })
      .expect(200)

    files = await db.file.findMany({
      where: { url: { in: [firstUrl, secondUrl] } },
    })
    fileByUrl = new Map(files.map((file) => [file.url, file]))
    assert.strictEqual(fileByUrl.get(secondUrl)?.resourceId, memberId)

    await request(app)
      .delete(`/members-files/members/${memberId}`)
      .send({ meta: { token: memberDeletionToken(user.id, memberId) } })
      .expect(204)

    files = await db.file.findMany({
      where: { url: { in: [firstUrl, secondUrl] } },
    })
    fileByUrl = new Map(files.map((file) => [file.url, file]))
    assert.strictEqual(fileByUrl.get(secondUrl)?.resourceId, null)
  })
})
