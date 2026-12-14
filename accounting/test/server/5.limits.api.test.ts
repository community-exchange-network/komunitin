import { describe, it } from "node:test"
import assert from "node:assert"
import { setupServerTest } from "./setup"
import { waitFor } from "./utils"
import { BaseControllerImpl } from "../../src/controller/base-controller"
import { sleep } from "../../src/utils/sleep"

describe("Credit limit features", async () => {
  const t = setupServerTest()

  await it('admin enable on-payment credit limit', async () => {
    const response = await t.api.patch('/TEST/currency/settings', {
      data: {
        attributes: {
          defaultOnPaymentCreditLimit: 1300
        }
      }
    }, t.admin)
    assert.equal(response.body.data.type, "currency-settings")
    assert.equal(response.body.data.attributes.defaultOnPaymentCreditLimit, 1300)
    assert.equal(response.body.data.attributes.defaultInitialCreditLimit, 1000)
  })

  await it('user increases credit limit after payment', async () => {
    await t.payment(t.account1.id, t.account2.id, 200, "Increase credit", "committed", t.user1)

    await waitFor(async () => {
      const a2 = (await t.api.get(`/TEST/accounts/${t.account2.id}`, t.user2)).body.data

      return a2.attributes.balance === 200 &&
            a2.attributes.creditLimit === 1200
    }, "Credit limit updated after payment", 15000, 500)

    const a1 = (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user2)).body.data
    assert.equal(a1.attributes.balance, -200)
    assert.equal(a1.attributes.creditLimit, 1000)
  })

  await it('user can indeed use credit limit', async () => {
    await t.payment(t.account2.id, t.account1.id, 1400, "Use credit", "committed", t.user2)

    await waitFor(async () => {
      const a1 = (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user2)).body.data

      return a1.attributes.balance === 1200 &&
            a1.attributes.creditLimit === 1300
    }, "Credit limit updated to max", 15000, 500)

    const a2 = (await t.api.get(`/TEST/accounts/${t.account2.id}`, t.user2)).body.data
    
    assert.equal(a2.attributes.balance, -1200)
    assert.equal(a2.attributes.creditLimit, 1200)

  })

  await it('disables and restores credit on payment for one account', async () => {
    const path = `/TEST/accounts/${t.account0.id}`
    await t.api.patch(`${path}/settings`, { data: { attributes: { onPaymentCreditLimit: 0 } } }, t.admin)
    await t.payment(t.account1.id, t.account0.id, 100, "Credit disabled", "committed", t.user1)
    await t.api.patch(`${path}/settings`, { data: { attributes: { onPaymentCreditLimit: null } } }, t.admin)
    await t.payment(t.account1.id, t.account0.id, 100, "Credit inherited", "committed", t.user1)
    await waitFor(async () => {
      const account = await t.api.get(path, t.admin)
      return account.body.data.attributes.creditLimit === 1100
    }, "Only the second payment increases credit", 15000, 500)
  })

  await it('disable on-payment credit limit', async () => {
    const response = await t.api.patch('/TEST/currency/settings', {
      data: {
        attributes: {
          defaultOnPaymentCreditLimit: false
        }
      }
    }, t.admin)
    assert.equal(response.body.data.type, "currency-settings")
    assert.equal(response.body.data.attributes.defaultOnPaymentCreditLimit, false)
  })

  await it('accept payment request from whitelisted accounts', async () => {
    // Account 0 accept payments from account 1.
    const response = await t.api.patch(`/TEST/accounts/${t.account0.id}/settings`, {
      data: {
        attributes: {
          acceptPaymentsWhitelist: [t.account1.id]
        }
      }
    }, t.admin)
    assert.deepEqual(response.body.data.attributes.acceptPaymentsWhitelist, [t.account1.id])

    const transfer = await t.payment(t.account0.id, t.account1.id, 300, "Whitelisted", "committed", t.user1)
    assert.equal(transfer.attributes.amount, 300)
    assert.equal(transfer.attributes.state, "committed")

  })

  await it('allows individual accounts to opt in to credit increases when the community default is zero', async () => {
    const path = `/TEST/accounts/${t.account0.id}`
    const credit = async () => (await t.api.get(path, t.admin)).body.data.attributes.creditLimit
    const initial = await credit()
    const setLimit = (onPaymentCreditLimit: number | null) =>
      t.api.patch(`${path}/settings`, { data: { attributes: { onPaymentCreditLimit } } }, t.admin)

    await setLimit(initial + 100)
    await t.payment(t.account1.id, t.account0.id, 10, "Community rule off", "committed", t.user1)
    await setLimit(null)
    await t.api.patch('/TEST/currency/settings', { data: { attributes: { defaultOnPaymentCreditLimit: 0 } } }, t.admin)
    await t.payment(t.account1.id, t.account0.id, 20, "Default off", "committed", t.user1)
    await setLimit(initial + 100)
    await t.payment(t.account1.id, t.account0.id, 30, "Opted in", "committed", t.user1)
    await waitFor(async () => await credit() === initial + 30, "Only the opted-in transfer increases credit", 15000, 500)
  })

  await it('keeps a request pending until the account inherits the community acceptance delay', async () => {
    const res = await t.api.patch(`/TEST/currency/settings`, {	
      data: {	
        attributes: {	
          defaultAcceptPaymentsAfter: 1	 // seconds
        }
      }	
    }, t.admin)
    assert.equal(res.body.data.attributes.defaultAcceptPaymentsAfter, 1)
    const path = `/TEST/accounts/${t.account1.id}/settings`
    await t.api.patch(path, { data: { attributes: { acceptPaymentsAfter: 0 } } }, t.admin)
    const transfer = await t.payment(t.account1.id, t.account2.id, 100, "Use credit", "committed", t.user2)
    assert.equal(transfer.attributes.state, "pending")
    const controller = t.app.komunitin.service as BaseControllerImpl
    await sleep(1000)
    await controller.cron()
    const pending = await t.api.get(`/TEST/transfers/${transfer.id}`, t.user2)
    assert.equal(pending.body.data.attributes.state, 'pending')
    await t.api.patch(path, { data: { attributes: { acceptPaymentsAfter: null } } }, t.admin)
    await controller.cron()
    const updated = await t.api.get(`/TEST/transfers/${transfer.id}`, t.user2)
    assert.equal(updated.body.data.attributes.state, "committed")
  })

  await it('allows individual accounts to opt in to delayed acceptance when the community default is zero', async () => {
    const path = `/TEST/accounts/${t.account1.id}/settings`
    const setDefault = (defaultAcceptPaymentsAfter: number | false) =>
      t.api.patch('/TEST/currency/settings', { data: { attributes: { defaultAcceptPaymentsAfter } } }, t.admin)
    const setDelay = (acceptPaymentsAfter: number | null) =>
      t.api.patch(path, { data: { attributes: { acceptPaymentsAfter } } }, t.admin)
    await setDefault(false)
    await setDelay(1)
    const transfer = await t.payment(t.account1.id, t.account2.id, 10, "Opt-in delay", "committed", t.user2)
    const stateAfterCron = async () => {
      await (t.app.komunitin.service as BaseControllerImpl).cron()
      return (await t.api.get(`/TEST/transfers/${transfer.id}`, t.user2)).body.data.attributes.state
    }
    await sleep(1000)
    assert.equal(await stateAfterCron(), 'pending')
    await setDelay(null)
    await setDefault(0)
    assert.equal(await stateAfterCron(), 'pending')
    await setDelay(1)
    assert.equal(await stateAfterCron(), 'committed')
  })

  await it('rechecks the whitelist even when the payer has no acceptance delay', async () => {
    await t.api.patch('/TEST/currency/settings', { data: { attributes: { defaultAcceptPaymentsAfter: 0 } } }, t.admin)
    const transfer = await t.payment(t.account0.id, t.account2.id, 10, "New whitelist entry", "committed", t.user2)
    assert.equal(transfer.attributes.state, "pending")
    await t.api.patch(`/TEST/accounts/${t.account0.id}/settings`, {
      data: { attributes: { acceptPaymentsWhitelist: [t.account1.id, t.account2.id] } }
    }, t.admin)
    await (t.app.komunitin.service as BaseControllerImpl).cron()
    const updated = await t.api.get(`/TEST/transfers/${transfer.id}`, t.admin)
    assert.equal(updated.body.data.attributes.state, "committed")
  })

  await it('cant set arbitrary currency options', async () => {
    await t.api.patch(`/TEST/currency/settings`, {
      data: {
        attributes: {
          invalid: 123
        }
      }
    }, t.admin, 400)
  })

  await it('allow payments setting', async() => {
    const s1 = await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: {
        attributes: {
          allowPayments: false,
          allowPaymentRequests: true
        }
      }
    }, t.admin)
    assert.equal(s1.body.data.attributes.allowPayments, false)
    assert.equal(s1.body.data.attributes.allowPaymentRequests, true)
    
    await t.payment(t.account1.id, t.account2.id, 10, "Cant pay", "committed", t.user1, 403)
    const t1 = await t.payment(t.account2.id, t.account1.id, 10, "Can request", "committed", t.user1)
    assert.equal(t1.attributes.state, "pending")
  })

  await it('allow payment requests setting', async() => {
    const s1 = await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: {
        attributes: {
          allowPayments: true,
          allowPaymentRequests: false
        }
      }
    }, t.admin)
    assert.equal(s1.body.data.attributes.allowPayments, true)
    assert.equal(s1.body.data.attributes.allowPaymentRequests, false)

    const t1 = await t.payment(t.account1.id, t.account2.id, 10, "Can pay", "committed", t.user1)
    assert.equal(t1.attributes.state, "committed")
    await t.payment(t.account2.id, t.account1.id, 10, "Cant request", "committed", t.user1, 403)
  })

  await it('set setting to group default', async() => {
    const s1 = await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, {
      data: {
        attributes: {
          allowPayments: null,
          allowPaymentRequests: null
        }
      }
    }, t.admin)
    assert.equal(s1.body.data.attributes.allowPayments, undefined)
    assert.equal(s1.body.data.attributes.allowPaymentRequests, undefined)
  })

})
