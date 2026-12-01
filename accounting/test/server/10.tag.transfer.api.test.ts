import { describe, it } from "node:test"
import assert from "node:assert"
import { validate as isUuid } from "uuid"

import { testTransfer } from './api.data'
import { setupServerTest } from './setup'

describe('Preauthorized transfers with NFC tags', async () => {
  const t = setupServerTest()

  await it('Create account tags', async () => {
    // Allow account 1 to have tags
    const adminResponse = await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: {
        attributes: {
          allowTagPayments: true,
        }
      }
    }, t.admin)

    assert.equal(adminResponse.body.data.type, 'account-settings')
    assert.equal(adminResponse.body.data.attributes.allowTagPayments, true)
    
    // Create tags for account 1
    const response = await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: {
        attributes: {
          tags: [{
            name: "Tag 1",
            value: "tag-1-1234567890",
          }, {
            name: "Tag 2",
            value: "tag-2-1234567890",
          }]
        }
      }
    }, t.user1)

    assert.equal(response.body.data.type, 'account-settings')
    assert.equal(response.body.data.attributes.allowTagPayments, true)
    assert.equal(response.body.data.attributes.tags.length, 2)
    assert.equal(response.body.data.attributes.tags[0].name, 'Tag 1')
    assert.ok(response.body.data.attributes.tags[0].updated)
    assert.ok(isUuid(response.body.data.attributes.tags[0].id))
    assert.equal(response.body.data.attributes.tags[1].name, 'Tag 2')

  })

  await it('Update account tags (forbidden)', async () => {
    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: {
        attributes: {
          tags: [{
            name: "Tag 1",
            value: "tag-1-1234567890",
          }]
        }
      }
    }, t.user2, 403)
    
  })

  await it('Get account tags', async () => {
    const response = await t.api.get(`/TEST/accounts/${t.account1.id}/settings`, t.user1)

    assert.equal(response.body.data.type, 'account-settings')
    assert.equal(response.body.data.attributes.allowTagPayments, true)
    assert.equal(response.body.data.attributes.tags.length, 2)

    assert.equal(response.body.data.attributes.tags[0].name, 'Tag 1')
    assert.ok(isUuid(response.body.data.attributes.tags[0].id))
    assert.ok(response.body.data.attributes.tags[0].updated)
    assert.equal(response.body.data.attributes.tags[0].value, undefined)
  })

  await it('Get account tags (unauthorized)', async () => {
    await t.api.get(`/TEST/accounts/${t.account1.id}/settings`, t.user2, 403)
  })

  await it('Reject tag IDs belonging to another account', async () => {
    const before = await t.api.get(`/TEST/accounts/${t.account1.id}/settings`, t.user1)
    const tags = before.body.data.attributes.tags

    await t.api.patch(`/TEST/accounts/${t.account2.id}/settings`, {
      data: { attributes: { tags: [{ id: tags[0].id, name: 'Unauthorized rename' }] } }
    }, t.user2, 403)

    const after = await t.api.get(`/TEST/accounts/${t.account1.id}/settings`, t.user1)
    assert.deepEqual(after.body.data.attributes.tags, tags)
  })

  await it('Transfer with tag', async () => {
    // allow user2 to perform payment requests with tags.
    await t.api.patch(`/TEST/accounts/${t.account2.id}/settings`, {
      data: {
        attributes: {
          allowTagPaymentRequests: true,
        }
      }
    }, t.admin)

    // payment request
    const response = await t.api.post(`/TEST/transfers`, {
      data: {
        attributes: {
          amount: 100,
          meta:{
            description: 'Transfer preauthorized with tag'
          },
          state: 'committed',
          authorization: {
            type: 'tag',
            value: 'tag-1-1234567890'
          }
        },
        relationships: {
          payer: { data: { type: 'accounts', id: t.account1.id }},
          payee: { data: { type: 'accounts', id: t.account2.id }},
        }
      }
    }, t.user2)
    assert.equal(response.body.data.attributes.state, 'committed')
    assert.equal(response.body.data.attributes.amount, 100)
    // Do not return authorization in response (by the moment)
    assert.equal(response.body.data.attributes.authorization, undefined)

    // check balances
    const response1 = await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)
    assert.equal(response1.body.data.attributes.balance, -100)

    const response2 = await t.api.get(`/TEST/accounts/${t.account2.id}`, t.user1)
    assert.equal(response2.body.data.attributes.balance, 100)

    
  })

  await it('Transfer with tag (invalid)', async () => {
    await t.api.post(`/TEST/transfers`, {
      data: {
        attributes: {
          amount: 100,
          meta: {
            description: 'Transfer preauthorized with tag',
          },
          state: 'committed',
          authorization: {
            type: 'tag',
            value: 'tag-X-XXXXXXXXXX'
          }
        },
        relationships: {
          payer: { data: { type: 'accounts', id: t.account1.id }},
          payee: { data: { type: 'accounts', id: t.account2.id }},
        }
      }
    }, t.user2, 403)

    await t.api.post(`/TEST/transfers`, {
      data: {
        attributes: {
          amount: 100,
          meta: {
            description: 'Transfer preauthorized with tag',
          },
          state: 'committed',
          authorization: {
            type: 'tag',
            value: 'tag-X-XXXXXXXXXX'
          }
        },
        relationships: {
          payer: { data: { type: 'accounts', id: t.account2.id }},
          payee: { data: { type: 'accounts', id: t.account1.id }},
        }
      }
    }, t.user1, 403)

  })

  await it('Tag lookup does not expose private balances', async () => {
    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: { attributes: { hideBalance: true } }
    }, t.admin)

    const response = await t.api.get('/TEST/accounts?filter[tag]=tag-1-1234567890', t.user2)
    assert.equal(response.body.data.length, 1)
    const account = response.body.data[0]
    assert.equal(account.id, t.account1.id)
    assert.equal(account.attributes.balance, undefined)
    assert.equal(account.attributes.creditLimit, undefined)
    assert.equal(account.attributes.maximumBalance, undefined)
  })
  
  await it('Cannot commit a tag payment request after disabling tag payments', async () => {
    const data = testTransfer(t.account1.id, t.account2.id, 10, 'Tag request', 'new')
    Object.assign(data.data.attributes, { authorization: { type: 'tag', value: 'tag-1-1234567890' } })
    const response = await t.api.post('/TEST/transfers', data, t.user2)
    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: { attributes: { allowTagPayments: false } }
    }, t.admin)
    await t.api.patch(`/TEST/transfers/${response.body.data.id}`, {
      data: { attributes: { state: 'committed' } }
    }, t.user2, 403)
  })

  it('Tags persist after updating account settings', async () => {
    // Update some other account setting
    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: {
        attributes: {
          allowTagPayments: false,
        }
      }
    }, t.admin)

    // Tags should still be there
    const response = await t.api.get(`/TEST/accounts/${t.account1.id}/settings`, t.user1)
    assert.equal(response.body.data.attributes.allowTagPayments, false)
    assert.equal(response.body.data.attributes.tags.length, 2)
    assert.equal(response.body.data.attributes.tags[0].name, 'Tag 1')
    assert.equal(response.body.data.attributes.tags[1].name, 'Tag 2')
  })

  it ('Tags persist after updating other accounts tags', async () => {
    // Update account 2 tags
    await t.api.patch(`/TEST/accounts/${t.account2.id}/settings`, {
      data: {
        attributes: {
          tags: [{
            name: "Tag A",
            value: "tag-A-1234567890",
          }]
        }
      }
    }, t.user2)

    // Account 1 tags should still be there
    const response = await t.api.get(`/TEST/accounts/${t.account1.id}/settings`, t.user1)
    assert.equal(response.body.data.attributes.allowTagPayments, false)
    assert.equal(response.body.data.attributes.tags.length, 2)
    assert.equal(response.body.data.attributes.tags[0].name, 'Tag 1')
    assert.equal(response.body.data.attributes.tags[1].name, 'Tag 2')
  })

  it('Rename a saved tag without rescanning and find the account with the same tag', async () => {
    const path = `/TEST/accounts/${t.account1.id}/settings`
    const settings = await t.api.get(path, t.user1)
    const [wallet, spare] = settings.body.data.attributes.tags
    const renamed = await t.api.patch(path, {
      data: { attributes: { tags: [{ id: wallet.id, name: 'Wallet' }, { id: spare.id, name: spare.name }] } }
    }, t.user1)
    assert.equal(renamed.body.data.attributes.tags.find((tag: { id: string }) => tag.id === wallet.id)?.name, 'Wallet')

    const response = await t.api.get(`/TEST/accounts?filter[tag]=tag-1-1234567890`, t.user2)
    assert.equal(response.body.data.length, 1)
    assert.equal(response.body.data[0].id, t.account1.id)
  })

  it('Keeps the previous tag and payment preferences when a replacement tag is already in use', async () => {
    const path = `/TEST/accounts/${t.account2.id}/settings`
    const before = (await t.api.get(path, t.user2)).body.data.attributes
    await t.api.patch(path, {
      data: { attributes: {
        acceptPaymentsAutomatically: !before.acceptPaymentsAutomatically,
        tags: [{ name: 'Replacement', value: 'tag-1-1234567890' }],
      } }
    }, t.user2, 400)

    const after = (await t.api.get(path, t.user2)).body.data.attributes
    assert.deepEqual(after.tags, before.tags)
    assert.equal(after.acceptPaymentsAutomatically, before.acceptPaymentsAutomatically)
  })

  it('can reuse an NFC tag after deleting its account', async () => {
    const tag = { name: 'Keyring', value: 'tag-to-reuse' }
    const settings = { data: { attributes: { tags: [tag] } } }
    await t.api.patch(`/TEST/accounts/${t.account0.id}/settings`, settings, t.admin)
    await t.api.delete(`/TEST/accounts/${t.account0.id}`, t.admin)
    await t.api.patch(`/TEST/accounts/${t.account2.id}/settings`, settings, t.user2)

    const lookup = await t.api.get(`/TEST/accounts?filter[tag]=${tag.value}`, t.user2)
    assert.deepEqual(lookup.body.data.map((account: { id: string }) => account.id), [t.account2.id])
  })
})
