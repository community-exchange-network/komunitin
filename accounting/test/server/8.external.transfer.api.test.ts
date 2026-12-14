import assert from "node:assert"
import { randomUUID } from "node:crypto"
import { http, HttpResponse } from "msw"
import { after, before, describe, it } from "node:test"
import request from "supertest"
import { config } from "../../src/config"
import { BaseControllerImpl } from "../../src/controller/base-controller"
import { CurrencyControllerImpl } from "../../src/controller/currency-controller"
import { createExternalToken } from "../../src/controller/external-jwt"
import { EventName } from "../../src/controller/features/notificatons"
import { logger } from "../../src/utils/logger"
import { CurrencySettings } from "../../src/model"
import { testCurrency, testTransfer, userAuth } from "./api.data"
import { AuthInfo } from "./net.client"
import { addHandlers, clearEvents, getEvents } from "./net.mock"
import { setupServerTest } from './setup'
import { waitFor } from "./utils"

describe("External transfers", async () => {
  const t = setupServerTest()
  before(() => {
    logger.level = "debug"
  })
  after(() => {
    logger.level = "info"
  })
  
  const eAdmin = userAuth("10")
  const eUser1 = userAuth("11")
  
  let eCurrency: any
  let eAccount1: any
  let eTrustline: any

  const externalTransfer = async (currency: any, externalCurrency: any, payer: any, payee: any, amount: number, description: string, state: string, auth: any, httpStatus = 201) => {
    const transfer = testTransfer(payer.id, payee.id, amount, description, state)
    if (payer.relationships.currency.data.id !== currency.id) {
      (transfer.data.relationships.payer.data as any).meta = { 
        external: true, 
        href: `${config.API_BASE_URL}/${externalCurrency.attributes.code}/accounts/${payer.id}` 
      }
    }
    if (payee.relationships.currency.data.id !== currency.id) {
      (transfer.data.relationships.payee.data as any).meta = {
        external: true, 
        href: `${config.API_BASE_URL}/${externalCurrency.attributes.code}/accounts/${payee.id}` 
      }
    }
    const response = await t.api.post(`/${currency.attributes.code}/transfers`, transfer, auth, httpStatus)
    return response.ok ? response.body.data : response.body
  }

  const reconcileExternalState = async (code: string, auth: AuthInfo) => {
    await t.api.post(`/${code}/trustlines/sync`, undefined, auth, 204)
  }
  
  before(async () => {
    // Create secondary currency
    const response = await t.api.post('/currencies', testCurrency({
      code: "EXTR",
      rate: {
        n: 1,
        d: 2
      }
    }), eAdmin)
    eCurrency = response.body.data
    // Create account in EXTR for user1
    eAccount1 = await t.createAccount(eUser1.user, "EXTR", eAdmin)
  })

  await it('unsuccesful external transfer - no trust', async () => {
    await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, 100, "TEST => EXTR", "committed", t.user1, 400)
    await externalTransfer(eCurrency, t.currency, eAccount1, t.account1, 100, "EXTR => TEST", "committed", eUser1, 400)
  })

  /**
   * Creates a new trustline from currency to trustedCurrency, enabling payments from trustedCurrency to currency.
   * Remember to call waitForPath() after this to ensure paths are available.
   * @returns 
   */
  const trustCurrency = async (currency: any, trustedCurrency: any, limit: number, auth: any) => {
    const srcCode = trustedCurrency.attributes.code
    const destCode = currency.attributes.code
    
    const response = await t.api.post(`/${destCode}/trustlines`, {
      data: {
        attributes: {
          limit
        },
        relationships: {
          trusted: {
            data: {
              type: "currencies",
              id: trustedCurrency.id,
              meta: {
                external: true,
                href: `${config.API_BASE_URL}/${srcCode}/currency`
              }
            }
          }
        }
      }
    }, auth)    
    return response.body.data
  }

  /**
   * amount in destination currency
   */
  const waitForPath = async (fromCurrency: any, toCurrency: any, amount: number) => {
    const controller = await t.app.komunitin.service.getCurrencyController(fromCurrency.attributes.code) as CurrencyControllerImpl
    const destAmount = (amount / 10 ** toCurrency.attributes.scale).toFixed(7)
    
    const path = await controller.ledger.quotePath({
      destCode: toCurrency.attributes.code,
      destIssuer: toCurrency.attributes.keys.issuer,
      amount: destAmount,
      retry: true
    })

    assert.ok(path, `Path not found from ${fromCurrency.attributes.code} to ${toCurrency.attributes.code}`)
    return path
  }

  await it('set trust to currency', async () => {
    // EXTR trusts TEST
    eTrustline = await trustCurrency(eCurrency, t.currency, 1000, eAdmin)
    await waitForPath(t.currency, eCurrency, 1000)

    assert.equal(eTrustline.attributes.limit, 1000)
    assert.equal(eTrustline.attributes.balance, 0)

    assert.equal(eTrustline.relationships.currency.data.id, eCurrency.id)

    assert.equal(eTrustline.relationships.trusted.data.id, t.currency.id)
    assert.strictEqual(eTrustline.relationships.trusted.data.meta.external, true)
  })
  
  await it('get trustline', async () => {
    const trustline = (await t.api.get(`/EXTR/trustlines/${eTrustline.id}`, eUser1)).body.data

    assert.equal(trustline.id, eTrustline.id)
    assert.equal(trustline.attributes.limit, 1000)
    assert.equal(trustline.attributes.balance, 0)
    assert.equal(trustline.relationships.currency.data.id, eCurrency.id)
    assert.equal(trustline.relationships.trusted.data.id, t.currency.id)
    assert.strictEqual(trustline.relationships.trusted.data.meta.external, true)
    assert.strictEqual(trustline.relationships.trusted.data.meta.href, eTrustline.relationships.trusted.data.meta.href)
  })
  

  await it('list trustlines', async () => {
    const trustlines = (await t.api.get(`/EXTR/trustlines`, eUser1)).body.data
    assert.equal(trustlines.length, 1)
    assert.equal(trustlines[0].id, eTrustline.id)
  })
  
  await it('successful external payment', async () => {
    // 100 TEST = 10 HOUR = 20 EXTR
    const transfer = await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, 100, "TEST => EXTR", "committed", t.user1)

    const checkTransfer = (transfer: any, test: boolean) => {
      assert.equal(transfer.attributes.amount, test ? 100 : 20)
      assert.equal(transfer.attributes.meta.description, "TEST => EXTR")
      assert.equal(transfer.attributes.state, "committed")
      assert.equal(transfer.relationships.payer.data.id, t.account1.id)
      assert.equal(transfer.relationships.payee.data.id, eAccount1.id)
      if (test) {
        assert.strictEqual(transfer.relationships.payer.data.meta, undefined)
        assert.strictEqual(transfer.relationships.payee.data.meta.external, true)    
      } else {
        assert.strictEqual(transfer.relationships.payer.data.meta.external, true)
        assert.strictEqual(transfer.relationships.payee.data.meta, undefined)  
      }
    }
    checkTransfer(transfer, true)

    // Check balances
    const a1 = (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)).body.data
    assert.equal(a1.attributes.balance, -100)
    const e1 = (await t.api.get(`/EXTR/accounts/${eAccount1.id}`, eUser1)).body.data
    assert.equal(e1.attributes.balance, 20)

    // Check transfer from EXTR point of view (list)
    const transfers = (await t.api.get(`/EXTR/transfers?sort=-created`, eUser1)).body.data
    checkTransfer(transfers[0], false)

    // Check transfer from EXTR point of view (get)
    const transfer1 = (await t.api.get('/EXTR/transfers/' + transfers[0].id, eUser1)).body.data
    checkTransfer(transfer1, false)

    // Check transfer from TEST point of view (list)
    const transfers2 = (await t.api.get(`/TEST/transfers?sort=-created`, t.user1)).body.data
    checkTransfer(transfers2[0], true)

    // Check transfer from TEST point of view (get)
    const transfer2 = (await t.api.get('/TEST/transfers/' + transfers2[0].id, t.user1)).body.data
    checkTransfer(transfer2, true)

  })

  await it("trustline balance", async () => {
    await reconcileExternalState("EXTR", eAdmin)
    const trustline = (await t.api.get(`/EXTR/trustlines/${eTrustline.id}`, eUser1)).body.data
    assert.equal(trustline.attributes.balance, -20)
  })

  await it('successful external payment request (immediate)', async () => {
    // Enable external payment requests in both currencies
    await t.api.patch(`/TEST/currency/settings`, { data: { attributes: { 
      enableExternalPaymentRequests: true,
      defaultAllowExternalPaymentRequests: true, 
      defaultAcceptExternalPaymentsAutomatically: true 
    } } }, t.admin)
    await t.api.patch(`/EXTR/currency/settings`, { data: { attributes: { 
      enableExternalPaymentRequests: true,
      defaultAllowExternalPaymentRequests: true, 
    } } }, eAdmin)

    // EXTR <= TEST
    const transfer = await externalTransfer(eCurrency, t.currency, t.account1, eAccount1, 20, "EXTR <= TEST", "committed", eUser1)
    // Check balances
    const a1 = (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)).body.data
    assert.equal(a1.attributes.balance, -200)
    const e1 = (await t.api.get(`/EXTR/accounts/${eAccount1.id}`, eUser1)).body.data
    assert.equal(e1.attributes.balance, 40)
    // Check transfers
    const transfer1 = (await t.api.get('/EXTR/transfers/' + transfer.id, eUser1)).body.data
    assert.equal(transfer1.attributes.state, "committed")
    assert.equal(transfer1.attributes.amount, 20)
    assert.strictEqual(transfer.relationships.payer.data.meta.external, true)
    
    // Include external resource.
    const response = (await t.api.get(`/TEST/transfers/${transfer.id}?include=payee`, t.user1)).body
    const transfer2 = response.data
    assert.equal(transfer2.attributes.state, "committed")
    assert.equal(transfer2.attributes.amount, 100)
    assert.strictEqual(transfer2.relationships.payee.data.meta.external, true)
    // Check included resource
    assert.equal(response.included.length, 1)
    assert.equal(response.included[0].id, transfer2.relationships.payee.data.id)
  })

  await it('account settings block external payments and requests', async () => {
    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, { data: { attributes: {
      allowExternalPayments: false,
      allowExternalPaymentRequests: false
    } } }, t.admin)

    await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, 100, "Payment denied", "committed", t.user1, 403)
    await externalTransfer(t.currency, eCurrency, eAccount1, t.account1, 100, "Request denied", "committed", t.user1, 403)

    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, { data: { attributes: {
      allowExternalPayments: null,
      allowExternalPaymentRequests: null
    } } }, t.admin)
  })

  await it('succesful external payment request (approval)', async () => {
    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, { data: { attributes: { 
      acceptExternalPaymentsAutomatically: false
    }}}, t.user1)
    // Create request EXTR <= TEST
    const transfer = await externalTransfer(eCurrency, t.currency, t.account1, eAccount1, 20, "EXTR <= TEST", "committed", eUser1)
    assert.equal(transfer.attributes.state, "pending")
    
    // Check transfers before approval
    const transfer1 = (await t.api.get('/EXTR/transfers/' + transfer.id, eUser1)).body.data
    assert.equal(transfer1.attributes.state, "pending")
    assert.equal(transfer1.attributes.amount, 20)
    assert.strictEqual(transfer.relationships.payer.data.meta.external, true)
    
    const transfer2 = (await t.api.get('/TEST/transfers/' + transfer.id, t.user1)).body.data
    assert.equal(transfer2.attributes.state, "pending")
    assert.equal(transfer2.attributes.amount, 100)
    assert.strictEqual(transfer2.relationships.payee.data.meta.external, true)

    // Approve request
    const approved = (await t.api.patch(`/TEST/transfers/${transfer.id}`, { data: { attributes: { state: "committed" } } }, t.user1)).body.data
    assert.equal(approved.attributes.state, "committed")

    // Check balances
    const a1 = (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)).body.data
    assert.equal(a1.attributes.balance, -300)
    const e1 = (await t.api.get(`/EXTR/accounts/${eAccount1.id}`, eUser1)).body.data
    assert.equal(e1.attributes.balance, 60)

    // Check transfer after approval
    const approved1 = (await t.api.get('/EXTR/transfers/' + transfer.id, eUser1)).body.data
    assert.equal(approved1.attributes.state, "committed")
    
    // Check transfer after approval
    const approved2 = (await t.api.get('/TEST/transfers/' + transfer.id, t.user1)).body.data
    assert.equal(approved2.attributes.state, "committed")

  })

  await it('unsuccesful external payment request (rejected)', async () => {
    clearEvents()
    // Create request EXTR <= TEST
    const transfer = await externalTransfer(eCurrency, t.currency, t.account1, eAccount1, 20, "EXTR <= TEST", "committed", eUser1)
    assert.equal(transfer.attributes.state, "pending")
    
    let events: any[] = []
    // Check transferPending notification
    await waitFor(async () => {
      events = getEvents()
      return events.length === 2
    }, "Expected 2 events", 500)
    assert.equal(events[0].attributes.name, EventName.TransferPending)
    assert.equal(events[0].attributes.code, "TEST")
    assert.equal(events[1].attributes.name, EventName.TransferPending)
    assert.equal(events[1].attributes.code, "EXTR")
    
    clearEvents()
    const rejected = (await t.api.patch(`/TEST/transfers/${transfer.id}`, { data: { attributes: { state: "rejected" } } }, t.user1)).body.data
    assert.equal(rejected.attributes.state, "rejected")
    await waitFor(async () => {
      events = getEvents()
      return events.length === 2
    }, "Expected 2 events", 500)
    
    
    assert.equal(events[0].attributes.name, EventName.TransferRejected)
    assert.equal(events[0].attributes.code, "TEST")
    assert.equal(events[1].attributes.name, EventName.TransferRejected)
    assert.equal(events[1].attributes.code, "EXTR")

    // Check balances
    const a1 = (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)).body.data
    assert.equal(a1.attributes.balance, -300)
    const e1 = (await t.api.get(`/EXTR/accounts/${eAccount1.id}`, eUser1)).body.data
    assert.equal(e1.attributes.balance, 60)

    // Check transfer after rejection
    const rejected1 = (await t.api.get('/EXTR/transfers/' + transfer.id, eUser1)).body.data
    assert.equal(rejected1.attributes.state, "rejected")
    
    // Check transfer after approval
    const rejected2 = (await t.api.get('/TEST/transfers/' + transfer.id, t.user1)).body.data
    assert.equal(rejected2.attributes.state, "rejected")

  })

  await it('rejects external transfers above the approved source amount', async () => {
    const controller = await t.app.komunitin.service.getCurrencyController("TEST")
    const payer = await controller.ledger.getAccount(t.account1.attributes.key)
    const balanceBefore = payer.balance()

    // Advertise a false rate so approving 100 TEST would debit 200 TEST.
    const currency = { ...eCurrency, id: randomUUID(), attributes: { ...eCurrency.attributes, rate: { n: 1, d: 4 } } }
    const account = {
      ...eAccount1,
      id: randomUUID(),
      relationships: { ...eAccount1.relationships, currency: { data: { type: 'currencies', id: currency.id } } }
    }
    const url = `https://remote.example/${currency.id}`
    addHandlers(
      http.get(`${url}/currency`, () => HttpResponse.json({ data: currency })),
      http.get(`${url}/accounts/${account.id}`, () => HttpResponse.json({ data: account })),
      http.post(`${url}/transfers`, async ({ request }) => HttpResponse.json(await request.json(), { status: 201 }))
    )
    const data = testTransfer(t.account1.id, account.id, 100, 'Approved source amount', 'committed')
    Object.assign(data.data.relationships.payee.data, {
      meta: { external: true, href: `${url}/accounts/${account.id}` }
    })

    const response = await t.api.post('/TEST/transfers', data, t.user1, 400)
    assert.equal(response.body.errors[0].detail, 'Quoted source amount exceeds the approved amount')
    await payer.update()
    assert.equal(payer.balance(), balanceBefore)
  })

  it("can trade without trust if in surplus", async () => {
    // The system listens to a stellar stream of external trades to update the external trader sell offers.
    // However I'm not able to make it work in the test environment, so we manually trigger the reconciliation here.
    await reconcileExternalState("EXTR", eAdmin)
    await reconcileExternalState("TEST", t.admin)

    const externalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(externalAccount.attributes.balance, 300) // From previous tests

    await externalTransfer(eCurrency, t.currency, eAccount1, t.account1, 40, "40 EXTR => 200 TEST without trust", "committed", eUser1, 201)
    const updatedExternalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(updatedExternalAccount.attributes.balance, 100)
  })

  it("can update external maximum balance", async () => {
    // increase account1 credit limit to allow for this test to pass:
    await t.api.patch(`/TEST/accounts/${t.account1.id}`, { data: { attributes: { creditLimit: 1000000 } } }, t.admin)
    
    // decrease maximum balance to 500 TEST
    const newMaxBalance = 500
    
    // Update maximum balance
    const updatedSettings = (await t.api.patch(`/TEST/currency/settings`, { data: { attributes: {
      externalTraderMaximumBalance: newMaxBalance
    } } }, t.admin)).body.data.attributes as CurrencySettings
    assert.strictEqual(updatedSettings.externalTraderMaximumBalance, newMaxBalance)
    // Check external account status
    const externalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(externalAccount.attributes.maximumBalance, newMaxBalance)
    assert.equal(externalAccount.attributes.balance, 100) // From previous tests

    // Try unsuccessful transaction exceeding maximum balance
    const available = externalAccount.attributes.maximumBalance - externalAccount.attributes.balance // 400 TEST available to reach maximum balance
    await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, available + 100, "500 TEST => 100 EXTR exceeding maximum balance", "committed", t.user1, 400) 
    
    // Try successful transaction within new maximum balance (up to full)
    await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, available, "400 TEST => 80 EXTR within maximum balance", "committed", t.user1, 201)
    
    // Can't set the maximum balance below current balance
    await t.api.patch(`/TEST/currency/settings`, { data: { attributes: {
      externalTraderMaximumBalance: newMaxBalance - 100
    } } }, t.admin, 400)

    // But can increase it
    const updatedMaxBalance = (await t.api.patch(`/TEST/currency/settings`, { data: { attributes: {
      externalTraderMaximumBalance: 10000
    } } }, t.admin)).body.data.attributes as CurrencySettings
    assert.strictEqual(updatedMaxBalance.externalTraderMaximumBalance, 10000)
    await waitForPath(t.currency, eCurrency, 200)
    // Now transfers increasing balance should work
    await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, 1000, "1000 TEST => 200 EXTR after removing maximum balance", "committed", t.user1, 201)
    // Check external account status
    const updatedExternalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(updatedExternalAccount.attributes.balance, 1500)

    // But can't surpass the EXTR trustline (1000 EXTR = 5000 TEST)
    await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, 4000, "TEST => EXTR exceeding trustline", "committed", t.user1, 400)

  })

  it("can fund an external trader after both its limits were zero", async () => {
    const admin = userAuth("zero-trader-admin")
    await t.createCurrency({ code: "ZERO", settings: {
      externalTraderMaximumBalance: 0,
      externalTraderCreditLimit: 0
    } }, admin)
    await t.api.patch('/ZERO/currency/settings', { data: { attributes: { externalTraderCreditLimit: 1000 } } }, admin)
    const [trader] = (await t.api.get('/ZERO/accounts?filter[code]=ZEROEXTR', admin)).body.data
    assert.equal(trader.attributes.creditLimit, 1000)
    assert.equal(trader.attributes.maximumBalance, 0)
  })

  it("can update external credit limit", async () => {
    // Check currency settings
    const currencySettings = (await t.api.get(`/TEST/currency/settings`, t.admin)).body.data.attributes
    assert.strictEqual(currencySettings.externalTraderCreditLimit, 1000)
    assert.strictEqual(currencySettings.externalTraderMaximumBalance, 10000)
    // Check external account status
    let externalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(externalAccount.attributes.balance, 1500) // From previous tests
    assert.equal(externalAccount.attributes.creditLimit, 1000)

    // TEST trusts EXTR
    const tTrustline = await trustCurrency(t.currency, eCurrency, 5000, t.admin)
    assert.equal(tTrustline.attributes.limit, 5000)
    assert.equal(tTrustline.attributes.balance, 0)

    // The amount is constrained by the TEST's external trader local balance 
    // of 1500 + credit limit of 1000 = 2500 TEST, not by the trustline limit of 5000 TEST.
    await waitForPath(eCurrency, t.currency, 2500)
    
    // Try successful transaction within credit limit
    await externalTransfer(eCurrency, t.currency, eAccount1, t.account1, 400, "400 EXTR => 2000 TEST within credit limit", "committed", eUser1)
    // Check external account status
    externalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(externalAccount.attributes.balance, -500) // 1500 - 2000
    // Try unsuccessful transaction exceeding credit limit
    await externalTransfer(eCurrency, t.currency, eAccount1, t.account1, 120, "120 EXTR => 600 TEST exceeding credit limit", "committed", eUser1, 400)
    
    // Update credit limit
    const updatedSettings = (await t.api.patch(`/TEST/currency/settings`, { data: { attributes: {
      externalTraderCreditLimit: 2000
    } } }, t.admin)).body.data.attributes as CurrencySettings
    assert.strictEqual(updatedSettings.externalTraderCreditLimit, 2000)

    // Check external account status
    externalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(externalAccount.attributes.balance, -500) // Balance hasn't changed
    assert.equal(externalAccount.attributes.creditLimit, 2000)

    // Now we should be able to transfer up to 1500 TEST (balance -500 + credit limit 2000)
    await waitForPath(eCurrency, t.currency, 1500)
    // Try successful transaction within new credit limit
    await externalTransfer(eCurrency, t.currency, eAccount1, t.account1, 120, "120 EXTR => 600 TEST within new credit limit", "committed", eUser1)
    // Check external account status
    externalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(externalAccount.attributes.balance, -1100)
    assert.equal(externalAccount.attributes.creditLimit, 2000)

    // Can't set the credit limit below current balance
    await t.api.patch(`/TEST/currency/settings`, { data: { attributes: {
      externalTraderCreditLimit: 1000
    } } }, t.admin, 400)

    // But can decrease it a bit
    await t.api.patch(`/TEST/currency/settings`, { data: { attributes: {
      externalTraderCreditLimit: 1500
    } } }, t.admin, 200)

  })

  it('settles pending external requests on external approval or expiry', async () => {
    const service = t.app.komunitin.service as BaseControllerImpl
    const settings = (attributes: object) =>
      t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, { data: { attributes } }, t.admin)
    await settings({ acceptPaymentsAutomatically: true, acceptExternalPaymentsAutomatically: false })
    const requestPayment = () => externalTransfer(eCurrency, t.currency, t.account1, eAccount1, 20, "Cron approval", "committed", eUser1)
    const state = async (id: string, code: string, auth: AuthInfo) =>
      (await t.api.get(`/${code}/transfers/${id}`, auth)).body.data.attributes.state
    const { id } = await requestPayment()
    await service.cron()
    assert.equal(await state(id, "TEST", t.user1), "pending")
    assert.equal(await state(id, "EXTR", eUser1), "pending")

    await settings({ acceptPaymentsAutomatically: false, acceptExternalPaymentsAutomatically: true })
    await service.cron()
    assert.equal(await state(id, "TEST", t.user1), "committed")
    assert.equal(await state(id, "EXTR", eUser1), "committed")

    await settings({ acceptPaymentsAutomatically: null, acceptExternalPaymentsAutomatically: false, acceptPaymentsAfter: 1 })
    const delayed = await requestPayment()
    assert.equal(delayed.attributes.state, "pending")
    await waitFor(async () => {
      await service.cron()
      return await state(delayed.id, "EXTR", eUser1) === "committed"
    }, "The payer's server should settle the expired request", 15000)
    await settings({ acceptPaymentsAfter: null })
  })

  it('can update currency conversion rate', async () => {
    // Make ample room for transfers
    await t.api.patch(`/TEST/currency/settings`, { data: { attributes: {
      externalTraderCreditLimit: 100000,
      externalTraderMaximumBalance: 200000
    } } }, t.admin)
    await t.api.patch(`/EXTR/currency/settings`, { data: { attributes: {
      externalTraderCreditLimit: 100000,
      externalTraderMaximumBalance: 200000
    } } }, eAdmin)
    let externalAccount = (await t.api.get(`/TEST/accounts?filter[code]=TESTEXTR`, t.admin)).body.data[0]
    assert.equal(externalAccount.attributes.creditLimit, 100000)
    assert.equal(externalAccount.attributes.maximumBalance, 200000)

    // Update conversion rate for TEST from 1/10 to 2/13
    const updatedCurrency = (await t.api.patch(`/TEST/currency`, { data: { attributes: {
      rate: { n: 2, d: 13 }
    } } }, t.admin)).body.data
    assert.equal(updatedCurrency.attributes.rate.n, 2)
    assert.equal(updatedCurrency.attributes.rate.d, 13)

    // Wait for Horizon to reflect the new rate in its payment quotes.
    await waitFor(async () => {
      const path = await waitForPath(t.currency, eCurrency, 1000 * (2 / 13) / (1 / 2))
      return Number(path.sourceAmount) <= 1000 / 10 ** t.currency.attributes.scale
    }, 'Expected a quote within the approved 1000 TEST')

    // Now 1000 TEST = 307 EXTR
    const transfer = await externalTransfer(t.currency, eCurrency, t.account1, eAccount1, 1000, "1000 TEST => 307 EXTR after rate update", "committed", t.user1)
    assert.equal(transfer.attributes.amount, 1000)
    // Check transfer from EXTR point of view
    const eTransfer = (await t.api.get(`/EXTR/transfers/${transfer.id}`, eUser1)).body.data
    assert.equal(eTransfer.attributes.amount, 307) // Rounded down

    // And the other way around
    /*
    
    const transfer2 = await externalTransfer(eCurrency, t.currency, eAccount1, t.account1, 100, "100 EXTR => 325 TEST after rate update", "committed", eUser1)
    assert.equal(transfer2.attributes.amount, 100)
    // Check transfer from TEST point of view
    const tTransfer2 = (await t.api.get(`/TEST/transfers/${transfer2.id}`, t.user1)).body.data
    assert.equal(tTransfer2.attributes.amount, 325) // Exact
    */

  })

  describe('verified incoming settlements', () => {
    const remoteId = randomUUID()
    const href = `https://remote.example/accounts/${remoteId}`
    let controller: CurrencyControllerImpl
    let hash: string | undefined

    const data = () => {
      const doc = testTransfer(remoteId, t.account1.id, 100, 'External settlement', 'committed')
      Object.assign(doc.data.relationships.payer.data, { meta: { external: true, href } })
      return doc
    }
    const credit = async () => (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)).body.data.attributes.creditLimit
    const pay = async () => {
      const payer = await controller.ledger.getAccount(t.account2.attributes.key)
      return await payer.pay({ payeePublicKey: t.account1.attributes.key, amount: controller.toStringAmount(10) }, {
        account: await controller.keys.retrieveKey(t.account2.attributes.key), sponsor: await controller.keys.sponsorKey()
      })
    }

    before(async () => {
      controller = await t.app.komunitin.service.getCurrencyController('TEST') as CurrencyControllerImpl
      await t.api.patch('/TEST/currency/settings', { data: { attributes: {
        defaultOnPaymentCreditLimit: await credit() + 10000
      } } }, t.admin)
      addHandlers(
        http.get(href, () => HttpResponse.json({ data: { ...t.account2, id: remoteId } })),
        http.get('https://remote.example/currency', () => HttpResponse.json({ data: t.currency })),
        http.post('https://remote.example/transfers', () => HttpResponse.json({ data: {
          type: 'transfers', id: randomUUID(), attributes: { state: 'committed', hash }
        } }, { status: 201 }))
      )
    })

    it('requires ledger proof and credits only the settled amount', async () => {
      const initialCredit = await credit()
      await t.api.post('/TEST/transfers', data(), t.user1, 400)
      assert.equal(await credit(), initialCredit)

      hash = (await pay()).hash
      const settled = (await t.api.post('/TEST/transfers', data(), t.user1)).body.data
      assert.equal(settled.attributes.state, 'committed')
      assert.equal(settled.attributes.amount, 10)
      await waitFor(async () => (await credit()) === initialCredit + 10)
    })

    it('stores incoming payment hashes and rejects their reuse', async () => {
      const initialCredit = await credit()
      const payment = await pay()
      const token = await createExternalToken(await controller.keys.retrieveKey(t.account2.attributes.key))
      const doc = data()
      Object.assign(doc.data.attributes, { hash: payment.hash })
      const notify = () => request(t.app).post('/TEST/transfers')
        .set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/vnd.api+json').send(doc)

      const settled = await notify().expect(201)
      assert.equal(settled.body.data.attributes.hash, payment.hash)
      await waitFor(async () => (await credit()) === initialCredit + 10)
      await notify().expect(400)
      assert.equal(await credit(), initialCredit + 10)
    })
  })

  it('creates concurrent transfers to the same uncached external account', { timeout: 10000 }, async () => {
    const id = randomUUID()
    const href = `https://peer.example/accounts/${id}`
    const waiting: (() => void)[] = []
    addHandlers(http.get(href, async () => {
      // Both lookups must miss the cache before either fetch completes.
      await new Promise<void>(resolve => {
        waiting.push(resolve)
        if (waiting.length === 2) waiting.forEach(resolve => resolve())
      })
      return HttpResponse.json({ data: { ...t.account2, id } })
    }))
    const doc = testTransfer(t.account1.id, id, 1, 'Concurrent external transfers', 'new')
    Object.assign(doc.data.relationships.payee.data, { meta: { external: true, href } })

    const responses = await Promise.all([
      t.api.post('/TEST/transfers', doc, t.user1),
      t.api.post('/TEST/transfers', doc, t.user1)
    ])
    assert.notEqual(responses[0].body.data.id, responses[1].body.data.id)
    for (const response of responses) {
      assert.equal(response.body.data.relationships.payee.data.id, id)
      assert.equal(response.body.data.relationships.payee.data.meta.href, href)
    }
  })

  it('pins external identities and ignores whitelists for immediate external approval', async () => {
    const href = `https://peer.example/accounts/${t.account2.id}`
    const otherHref = `https://other.example/accounts/${t.account2.id}`
    addHandlers(
      http.get('https://peer.example/accounts/:id', ({ params }) =>
        HttpResponse.json({ data: { ...t.account2, id: params.id } })),
      http.get(otherHref, () => HttpResponse.json({ data: t.account2 }))
    )

    // A claimed account UUID must not overwrite an already trusted currency.
    const collision = testTransfer(eAccount1.id, t.currency.id, 1, 'Identity collision', 'new')
    Object.assign(collision.data.relationships.payee.data, {
      meta: { external: true, href: `https://peer.example/accounts/${t.currency.id}` }
    })
    await t.api.post('/EXTR/transfers', collision, eUser1, 400)

    const doc = testTransfer(t.account1.id, t.account2.id, 1, 'Pinned external identity', 'new')
    const payee = Object.assign(doc.data.relationships.payee.data, { meta: { external: true, href } })
    await t.api.post('/TEST/transfers', doc, t.user1)
    const controller = await t.app.komunitin.service.getCurrencyController('TEST') as CurrencyControllerImpl
    await controller.db.externalResource.update({
      where: { tenantId_id: { tenantId: 'TEST', id: t.account2.id } }, data: { updated: new Date(0) }
    })
    payee.meta.href = otherHref
    await t.api.post('/TEST/transfers', doc, t.user1, 400)
    payee.meta.href = href

    await t.api.patch('/TEST/currency/settings', { data: { attributes: {
      enableExternalPaymentRequests: true
    } } }, t.admin)
    const settings = { acceptPaymentsWhitelist: [t.account2.id], acceptExternalPaymentsAutomatically: false,
      allowExternalPaymentRequests: true }
    await t.api.patch(`/TEST/accounts/${t.account1.id}/settings`, { data: { attributes: settings } }, t.admin)
    const token = await createExternalToken(await controller.keys.retrieveKey(t.account2.attributes.key))
    doc.data.attributes.state = 'committed'
    const notify = () => request(t.app).post('/TEST/transfers')
      .set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/vnd.api+json').send(doc)
    const balance = (await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)).body.data.attributes.balance
    const pending = await notify()
    assert.equal(pending.status, 201, pending.text)
    assert.equal(pending.body.data.attributes.state, 'pending')

    // Exercise currency defaults without an account-level whitelist.
    await controller.db.account.update({
      where: { id: t.account1.id },
      data: { settings: { acceptExternalPaymentsAutomatically: false, allowExternalPaymentRequests: true } }
    })
    await t.api.patch('/TEST/currency/settings', { data: { attributes: {
      defaultAcceptPaymentsWhitelist: [t.account2.id]
    } } }, t.admin)
    const defaultWhitelisted = await notify()
    assert.equal(defaultWhitelisted.status, 201, defaultWhitelisted.text)
    assert.equal(defaultWhitelisted.body.data.attributes.state, 'pending')
    assert.equal((await t.api.get(`/TEST/accounts/${t.account1.id}`, t.user1)).body.data.attributes.balance, balance)
  })
})
