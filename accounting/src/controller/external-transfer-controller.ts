import { FullAccount, Currency, InputTransfer, FullTransfer, TransferState, UpdateTransfer, User, userHasAccount, Account } from "../model";
import { AbstractCurrencyController } from "./abstract-currency-controller";
import { isExternalResourceIdentifier } from "./external-resource-controller";
import { Context } from "../utils/context";
import { badRequest, forbidden, internalError, noTrustPath } from "../utils/error";
import { ExternalResource, ExternalResourceIdentifier } from "../model/resource";
import { AtLeast, WithRequired } from "../utils/types";
import { TransferSerializer } from "../server/serialize";
import { createExternalToken } from "./external-jwt";
import { config } from "../config";
import { mount } from "../server/parse";
import { toStringAmount } from "./currency-controller";
import Big from "big.js"
import { LedgerTransfer } from "../ledger"

type ExternalPayeeTransfer = WithRequired<FullTransfer, "externalPayee">
type ExternalPayerTransfer = WithRequired<FullTransfer, "externalPayer">

/**
 * This function does not round the result.
 */
function convertAmount(amount: number, from: AtLeast<Currency, "rate">, to: AtLeast<Currency,"rate">) {
  return amount * from.rate.n / from.rate.d * to.rate.d / to.rate.n
}

/**
 * This class implements the external transfers. There are requests to be handled:
 * 
 * 1. Create transfers (/POST transfers)
 * 
 * 1.1 Local payer, external payee (this can be submitted by this server)
 * 1.1.1 Local user pays
 * 1.1.2 External service requests payment
 * 
 * 1.2 External payer, local payee (this can't be submitted by this server)
 * 1.2.1 Local user requests payment
 * 1.2.2 External service notifies payment
 * 
 * 2. Update transfers (/PATCH transfers/:id)
 * 
 * 2.1 Local payer, external payee (this can be submitted by this server)
 * 2.1.1 Local user accepts/rejects payment request
 * 
 * 2.2 External payer, local payee (this can't be submitted by this server)
 * 2.2.1 External service notifies payment request acceptance/rejection
 * 
 * There are two main flows:
 * 
 * 1 External Payment
 * 
 * The user creates a payment transfer (1.1.1). The service submits the transaction 
 * and notifies the external service, which receives a notification request (1.2.2).
 * 
 * 
 */
export class ExternalTransferController extends AbstractCurrencyController {
  /**
   * Helper to check whether the input transfer is external.
   */
  public isExternalInputTransfer(data: InputTransfer) {
    const isExternalPayer = isExternalResourceIdentifier(data.payer) 
    const isExternalPayee = isExternalResourceIdentifier(data.payee)

    return isExternalPayer || isExternalPayee
  }
  /**
   * Helper to check whether a loaded transfer is external.
   */
  public isExternalTransfer(transfer: FullTransfer) {
    return transfer.externalPayee || transfer.externalPayer
  }


  private externalPaymentsAllowed(payer: FullAccount) {
    return payer.settings.allowExternalPayments ?? this.currency().settings.defaultAllowExternalPayments
  }

  private checkExternalPaymentsAllowed(payer: FullAccount) {
    if (!this.externalPaymentsAllowed(payer)) {
      throw forbidden("Account is not allowed to make external payments")
    }
  }

  private checkExternalPaymentRequestsAllowed(account: FullAccount) {
    if (!(account.settings.allowExternalPaymentRequests ?? this.currency().settings.defaultAllowExternalPaymentRequests)) {
      throw forbidden("Account is not allowed to use external payment requests")
    }
  }

  /**
   * This is the main function to create an external transfer. 
   */
  public async createExternalTransfer(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    const isExternalPayer = isExternalResourceIdentifier(data.payer) 
    const isExternalPayee = isExternalResourceIdentifier(data.payee)

    if (isExternalPayer && isExternalPayee) {
      throw badRequest("Both payer and payee cannot be external")
    }

    if (isExternalPayee) {
      return await this.createTransferExternalPayee(ctx, data)
    } else if (isExternalPayer) {
      return await this.createTransferExternalPayer(ctx, data)
    }

    throw badRequest("Either payer or payee must be external")

  }

  /**
   * Payment to external account. 
   */
  private async createTransferExternalPayee(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    if (ctx.type === "external") {
      return await this.createTransferExternalPayeeExternalUser(ctx, data)
    } else {
      return await this.createTransferExternalPayeeLocalUser(ctx, data)
    }
  }

  /**
   * Handle the case of a transfer with external payee and local payer initiated by an external service. 
   */
  private async createTransferExternalPayeeExternalUser(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    if (!this.currency().settings.enableExternalPaymentRequests) {
      throw forbidden(`External payment requests are disabled.`)
    }
    // Check that the transfer is in committed state.
    if (data.state !== "committed") {
      throw badRequest(`The transfer state must be "committed"`)
    }
    // Check that the local payer account exists and has the sufficient rights.
    const payer = await this.accounts().getFullAccount(data.payer.id)
    this.checkExternalPaymentRequestsAllowed(payer)
    // Check that the logged in external user matches the external payee account in the provided transfer.
    const externalPayee = await this.getExternalAccount(ctx, data.payee as ExternalResourceIdentifier)
    if (externalPayee.resource.key !== ctx.accountKey) {
      throw forbidden(`The logged in external user key ${ctx.accountKey} does not match the payee key ${externalPayee.resource.key}`)
    }
    // Create the transfer record with state = "new".
    const transfer = await this.transfers().createTransferRecord(data, payer, this.currency().externalAccount, this.currency().admin)
    transfer.externalPayee = externalPayee
    
    await this.db().externalTransfer.create({ 
      data: {
        id: transfer.id,
        externalPayeeId: transfer.externalPayee.id
      }
    })

    // Submit the transfer.
    await this.updateTransferStateExternalPayee(ctx, transfer as ExternalPayeeTransfer, data.state, this.currency().admin, false)

    // Return the response.
    return transfer

  }  
  
  /**
   * Handle the case of a transfer with local payer and external payee initiated by a local user.
   */
  private async createTransferExternalPayeeLocalUser(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    if (!this.currency().settings.enableExternalPayments) {
      throw forbidden(`External payments are disabled.`)
    }
    const user = await this.users().checkUser(ctx)

    // Check that the user is either the admin or the payer.
    const payer = await this.accounts().getFullAccount(data.payer.id)
    if (!this.users().isAdmin(user) 
      && !userHasAccount(user, payer)) {
      throw forbidden("User is not allowed to transfer from this account")
    }

    this.checkExternalPaymentsAllowed(payer)

    // Create local transfer record with "new" state.
    const transfer = await this.transfers().createTransferRecord(data, payer, this.currency().externalAccount, user)

    // Create external transfer record
    transfer.externalPayee = await this.getExternalAccount(ctx, data.payee as ExternalResourceIdentifier)

    await this.db().externalTransfer.create({ 
      data: {
        id: transfer.id,
        externalPayeeId: transfer.externalPayee.id
      }
    })

    await this.updateTransferStateExternalPayee(ctx, transfer as ExternalPayeeTransfer, data.state, user, false)

    return transfer
  }

  /**
   * Payment from external account.
   */
  private async createTransferExternalPayer(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    // The payer is external and the payee is local, so it is the remote server that 
    // needs to submit the transfer to the ledger.There are 2 cases:

    if (ctx.type === "external") {
      // 1 - The submitter is an external service and the transaction has already been submitted to the 
      // ledger. This is supported.
      return await this.createTransferExternalPayerExternalUser(ctx, data)
    } else {
      // 2 - The submitter is a user from our local currency trying to create a payment request from an
      // external account. 
      return await this.createTransferExternalPayerLocalUser(ctx, data)
    }
  }

 /**
   * Handle the case of a transfer with external payer and local payee and initiated by an external service.
   * 
   * Since the other service is the payer's, this case just acknowledges a submitted transfer.
   */
  private async createTransferExternalPayerExternalUser(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    // Case 1.
    if (data.state !== "committed") {
      throw badRequest(`Only "committed" transfers can be created externally by the external payer.`)
    }

    const payee = await this.accounts().getFullAccount(data.payee.id)
    const externalPayer = await this.externalResources().getExternalResource<FullAccount>(ctx, data.payer as ExternalResourceIdentifier)
    const ledgerTransfer = await this.verifyIncomingPayment(ctx, data.hash, externalPayer.resource.key, payee)

    // Compute the amount from the ledger data.
    data.amount = this.currencyController.toIntegerAmount(ledgerTransfer.amount)

    // All checks ok, so create the transfer record (in "new" state).
    const transfer = await this.transfers().createTransferRecord(data, this.currency().externalAccount, payee, this.currency().admin)
    transfer.externalPayer = externalPayer
    // and the external transfer record.
    await this.db().externalTransfer.create({
      data: {
        id: transfer.id,
        externalPayerId: externalPayer.id,
      }
    })
    await this.commitIncomingPayment(transfer, ledgerTransfer)
    return transfer  
  }  

  /**
   * Handle the case of a transfer with external payer and local payee and initiated by a local user.
   * 
   * Since the other is the payer's, this case just notifies the payer service.
   */
  private async createTransferExternalPayerLocalUser(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    // Check that the local currency supports external payment requests.
    if (!this.currency().settings.enableExternalPaymentRequests) {
      throw forbidden(`External payment requests are disabled.`)
    }

    // Check the caller is a local user.
    const user = await this.users().checkUser(ctx)

    // Check that the user is either the admin or the payee.
    const payee = await this.accounts().getFullAccount(data.payee.id)
    if (!this.users().isAdmin(user) 
      && !userHasAccount(user, payee)) {
      throw forbidden("User is not allowed to transfer from this account")
    }

    // Check that the account is allowed to make external payment requests
    this.checkExternalPaymentRequestsAllowed(payee)

    // Create local transfer record with "new" state.
    const transfer = await this.transfers().createTransferRecord(data, this.currency().externalAccount, payee, user)

    // Create external transfer record
    transfer.externalPayer = await this.getExternalAccount(ctx, data.payer as ExternalResourceIdentifier)

    const externalTransferRecord = await this.db().externalTransfer.create({ 
      data: {
        id: transfer.id,
        externalPayerId: transfer.externalPayer.id
      }
    })

    // We can't submit the transfer to the ledger since it needs to be signed by the 
    // payer account. All we can do is to ask the payer service.
    const result = await this.notifyTransferExternalPayer(ctx, transfer as ExternalPayerTransfer)
    
    // The remote response is a notification; only the ledger proves settlement.
    if (result.state === "committed") {
      const payment = await this.verifyIncomingPayment(ctx, result.hash, transfer.externalPayer.resource.key, payee)
      await this.commitIncomingPayment(transfer, payment)
    } else if (["pending", "rejected", "failed"].includes(result.state)) {
      await this.transfers().applyTransferState(transfer, result.state)
    } else {
      throw badRequest("Invalid external payment response state")
    }

    return transfer
  }


  /**
   * This is the main function to update an external transfer.
   * 
   * This function is called when accepting/rejecting an external payment request.
   */
  public async updateExternalTransfer(ctx: Context, data: UpdateTransfer, transfer: FullTransfer): Promise<FullTransfer> {
    // There are two use cases for this function:
    if (transfer.state !== "pending") {
      throw badRequest("Only pending external transfers can be updated")
    }
    if (transfer.externalPayer && ctx.type == "external") {
      // 1 - The external service notifies us about the acceptance/rejection of a previously requested payment.
      return await this.updateTransferExternalPayerExternalUser(ctx, data, transfer as ExternalPayerTransfer)
    } else if (transfer.externalPayee && ctx.type !== "external") {
      // 2 - The payer accepts/rejects the external payment request.
      return await this.updateTransferExternalPayeeLocalUser(ctx, data, transfer as ExternalPayeeTransfer)
    } else {
      throw badRequest("Invalid external transfer update")
    }
  }
  /**
   * Update transfer as notified by external payer. 
   */
  private async updateTransferExternalPayerExternalUser(ctx: Context, data: UpdateTransfer, transfer: ExternalPayerTransfer) {
    if (!data.state) {
      throw badRequest("The state must be provided for an external transfer update.")
    }
    // Check the external payer is authenticated
    if (transfer.externalPayer?.resource.key !== ctx.accountKey) {
      throw forbidden("The logged in external payer is not the payer of the transfer")
    }

    this.transfers().checkTransferTransition(transfer, data.state)

    if (data.state === "committed") {
      const payment = await this.verifyIncomingPayment(ctx, data.hash, transfer.externalPayer.resource.key, transfer.payee)
      await this.commitIncomingPayment(transfer, payment)
    } else if (["rejected", "failed"].includes(data.state)) {
      // The external payer has rejected the payment request
      await this.transfers().applyTransferState(transfer, data.state)
    } else {
      throw badRequest("Invalid state for an external transfer update.")
    }
    return transfer
  }

  /** Bind an incoming payment notification to successful, unused local-asset settlement. */
  private async verifyIncomingPayment(ctx: Context, hash: string | undefined, payer: string, payee: FullAccount) {
    if (!hash) {
      throw badRequest("The hash must be provided for a committed external transfer")
    }
    const payment = await this.currencyController.ledger.getTransfer(hash)
    if (ctx.type === "external" && payment.payer !== ctx.accountKey) {
      throw forbidden("The logged in external payer is not the payer of the transfer")
    }
    if (payment.payer !== payer || payment.payee !== payee.key) {
      throw badRequest("The payer or payee do not match the ledger transfer data")
    }
    const keys = this.currency().keys
    if ([keys.issuer, keys.credit, keys.externalTrader, keys.externalIssuer, keys.disabledAccountsPool].includes(payment.payer)) {
      throw badRequest("Internal currency funding is not an incoming payment")
    }
    const asset = this.currencyController.ledger.asset()
    if (payment.asset.code !== asset.code || payment.asset.issuer !== asset.issuer) {
      throw badRequest("The payment asset does not match the local currency")
    }
    const used = await this.db().transfer.findFirst({
      where: { hash: { equals: payment.hash, mode: "insensitive" } }, select: { id: true }
    })
    if (used) {
      throw badRequest("The payment has already been recorded")
    }
    // Old incoming POSTs did not store their hash due to a bug. We check the ledger transaction
    // is newer than the last legacy transfer without a recorded hash for this account.
    const legacy = await this.db().transfer.findFirst({
      where: { payeeId: payee.id, state: "committed", hash: null,
        externalTransfer: { is: { externalPayerId: { not: null } } } },
      orderBy: { updated: "desc" }, select: { updated: true }
    })
    if (legacy && payment.created <= legacy.updated) {
      throw badRequest("The payment could be a duplicate of an older incoming payment without a recorded hash")
    }
    return payment
  }

  /** Save authoritative settlement facts together before notifying credit/event consumers. */
  private async commitIncomingPayment(transfer: FullTransfer, payment: LedgerTransfer) {
    transfer.amount = this.currencyController.toIntegerAmount(payment.amount)
    transfer.hash = payment.hash
    await this.transfers().applyTransferState(transfer, "committed")
  }

  private async updateTransferExternalPayeeLocalUser(ctx: Context, data: UpdateTransfer, transfer: ExternalPayeeTransfer) {
    const user = await this.users().checkUser(ctx)

    // Check the payer is local.
    if (transfer.externalPayer) {
      throw badRequest("External payment requests can't be updated")
    }
    // Check the user has enough permission.
    if (!(this.users().isAdmin(user) || userHasAccount(user, transfer.payer))) {
      throw forbidden("User is not allowed to update this external transfer")
    }
    if (data.state !== undefined) {
      if (data.state === "committed" && transfer.state !== data.state) {
        this.checkExternalPaymentsAllowed(transfer.payer)
      }
      await this.updateTransferStateExternalPayee(ctx, transfer as ExternalPayeeTransfer, data.state, user, true)
    }
    return transfer

  }

  /**
   * Checks and updates the state of a transfer with external payee, and eventually submits the transfer to the ledger.
   */
  private async updateTransferStateExternalPayee(ctx: Context, transfer: ExternalPayeeTransfer, state: TransferState, user: User, isUpdate: boolean) {
    if (transfer.state == state) {
      return
    }
    this.transfers().checkTransferTransition(transfer, state)
    
    if (state === "committed") {
      // Cases for direct submission:
      // - Payment requested by the payer or the payer's admin.
      // - Scheduled approval of a pending request by the system.
      // - Payment requested by the external payee but local payer configured to automatically accept it.
      if (
        (ctx.type === "user" && (userHasAccount(user, transfer.payer) || this.users().isAdmin(user)))
        || (ctx.type === "system" && isUpdate)
        || (ctx.type === "external" && this.submitExternalPaymentRequestsImmediately(transfer))
      ) {
        await this.transfers().applyTransferState(transfer, "submitted")
        try {
          const transaction = await this.submitTransferExternalPayee(ctx, transfer, user)
          transfer.hash = transaction.hash
          await this.transfers().applyTransferState(transfer, "committed")
        } catch (e) {
          await this.transfers().applyTransferState(transfer, "failed")
          throw e
        }
      } else if (ctx.type === "external") {
        // In case the transfer was externally initiated but not immediately submitted, save it as 
        // "pending" waiting for the payer to approve it.
        await this.transfers().applyTransferState(transfer, "pending")
      } else {
        throw forbidden("User is not allowed to commit this external transfer")
      }
    } else if (state ===  "rejected") {
      await this.transfers().applyTransferState(transfer, "rejected")
    }
    
    // Notify the external server about the transfer if the action was initiated locally. 
    // If the action was initiated by the external server, the request response will do the job.
    if (ctx.type !== "external") {
      await this.notifyTransferExternalPayee(ctx, transfer, isUpdate)
    }
  }

  /**
   * Submits an external payment to the ledger through a path payment.
   */
  private async submitTransferExternalPayee(ctx: Context, transfer: ExternalPayeeTransfer, user: User) {
    const externalCurrency = await this.getExternalAccountCurrency(ctx, transfer.externalPayee)

    // Convert the amount to the payee (remote) currency.
    const payeeAmount = convertAmount(transfer.amount, this.currency(), externalCurrency.resource)
    const payeeAmountLedger = toStringAmount(externalCurrency.resource, payeeAmount)
    
    const path = await this.currencyController.ledger.quotePath({
      destCode: externalCurrency.resource.code,
      destIssuer: externalCurrency.resource.keys.issuer,
      amount: payeeAmountLedger,
    })

    // There is no trust path between these two accounts. The transfer is not possible.
    if (!path) {
      throw noTrustPath(`No trust path from currency ${this.currency().code} to ${externalCurrency.resource.code}`)
    }
    // The quoted debit must stay within the locally approved amount.
    if (Big(path.sourceAmount).gt(this.currencyController.toStringAmount(transfer.amount))) {
      throw badRequest("Quoted source amount exceeds the approved amount")
    }

    const ledgerPayer = await this.currencyController.ledger.getAccount(transfer.payer.key)
    const transaction = await ledgerPayer.externalPay({
        payeePublicKey: transfer.externalPayee.resource.key,
        amount: payeeAmountLedger,
        path
      }, {
        account: await (this.users().isAdmin(user) ? this.keys().adminKey() : this.keys().retrieveKey(transfer.payer.key)),
        sponsor: await this.keys().sponsorKey()
      })
    
    return transaction
  }


  private async getExternalAccount(ctx: Context, resourceId: ExternalResourceIdentifier) {
    // Fetch and save external account.
    return await this.externalResources().getExternalResource<FullAccount>(ctx, resourceId)
  }

  private async getExternalAccountCurrency(ctx: Context, externalAccount: ExternalResource<Account>) {
    // Build the currency URL from the account URL.
    const currencyHref = externalAccount.href.substring(0, externalAccount.href.lastIndexOf("/accounts/")) + "/currency"
    const currencyResourceId = {
      id: externalAccount.resource.currency.id,
      type: "currencies",
      meta: {
        href: currencyHref,
        external: true as const
      }
    }
    // Fetch and save external currency for later use.
    return await this.externalResources().getExternalResource<Currency>(ctx, currencyResourceId)
  }

  

  /**
   * Whether an external payment request can be automatically submitted without manual approval.
   */
  private submitExternalPaymentRequestsImmediately(transfer: FullTransfer) {
    return transfer.payer.settings.acceptExternalPaymentsAutomatically ?? this.currency().settings.defaultAcceptExternalPaymentsAutomatically
  }

  /** Only the payer's server can approve a pending external request. */
  canAcceptPendingTransfer(transfer: FullTransfer, expired: boolean) {
    return !!transfer.externalPayee && this.externalPaymentsAllowed(transfer.payer)
      && (expired || this.submitExternalPaymentRequestsImmediately(transfer))
  }

  private buildTransfersEndpoint(account: ExternalResource<Account>) {
    return account.href.substring(0, account.href.lastIndexOf("/accounts/")) + "/transfers"
  }

  private accountToExternal(account: FullAccount): ExternalResource<FullAccount> {
    return {
      id: account.id,
      type: "accounts",
      href: `${config.API_BASE_URL}/${this.currency().code}/accounts/${account.id}`,
      resource: account
    }
  }

  private async notifyTransferExternalPayee(ctx: Context, transfer: ExternalPayeeTransfer, isUpdate: boolean) {
    // Build the external transfers endpoint from the account endpoint.
    const endpoint = this.buildTransfersEndpoint(transfer.externalPayee)
    if (!isUpdate) {
      // Build the transfer JSON:API object for the external service.
      const externalPayerTransfer: ExternalPayerTransfer = {
        ...transfer,
        externalPayee: undefined,
        payee: transfer.externalPayee.resource,
        externalPayer: this.accountToExternal(transfer.payer),
      }

      // Convert amount to payee currency
      const externalCurrency = await this.getExternalAccountCurrency(ctx, transfer.externalPayee)
      // We round down the amount so what the payee receives is at least what we notify.
      const payeeAmount = Math.floor(convertAmount(transfer.amount, this.currency(), externalCurrency.resource))
      externalPayerTransfer.amount = payeeAmount
      
      const response = await this.notifyCreateExternalTransfer(ctx, endpoint, externalPayerTransfer, transfer.payer.key)
      return response
    } else {
      const updateDoc = {
        data: {
          id: transfer.id,
          type: "transfers",
          attributes: {
            state: transfer.state,
            hash: transfer.hash
          }
        }
      }
      const url = `${endpoint}/${transfer.id}`
      const response = await this.notifyExternalTransferRequest("PATCH", url, updateDoc, transfer.payer.key)
      return response
    }
  }

  private async notifyTransferExternalPayer(ctx: Context, transfer: ExternalPayerTransfer) {
    // Build the external transfers endpoint from the account endpoint.
    const endpoint = this.buildTransfersEndpoint(transfer.externalPayer)

    // Build the transfer JSON:API object for the external service.
    const externalPayeeTransfer: ExternalPayeeTransfer = {
      ...transfer,
      state: "committed",
      externalPayer: undefined,
      payer: transfer.externalPayer.resource,
      externalPayee: this.accountToExternal(transfer.payee),
    }

    // Convert amount to payer currency
    const externalCurrency = await this.getExternalAccountCurrency(ctx, transfer.externalPayer)

    // We round up the amount to make sure the payer covers the required amount.
    const payerAmount = Math.ceil(convertAmount(transfer.amount, this.currency(), externalCurrency.resource))
    externalPayeeTransfer.amount = payerAmount

    const response = await this.notifyCreateExternalTransfer(ctx, endpoint, externalPayeeTransfer, transfer.payee.key)
    return response
  }

  private async notifyCreateExternalTransfer(ctx: Context, endpoint: string, transfer: FullTransfer, publicKey: string) {
    const data = await TransferSerializer.serialize(transfer)
    return await this.notifyExternalTransferRequest("POST", endpoint, data, publicKey)
  }

  private async notifyExternalTransferRequest(method: "POST"|"PATCH", url: string, data: any, publicKey: string) {
    // Build the external auth token
    const key = await this.keys().retrieveKey(publicKey)
    const token = await createExternalToken(key)
    // Perform the HTTP request
    const response = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/vnd.api+json",
        "Authorization": `Bearer ${token}`,
      },
      body: JSON.stringify(data)
    })
    // Check the response
    if (!response.ok) {
      let body = undefined
      try {
        body = await response.text()
      } catch (e) {}
      throw internalError(`Failed to notify transfer to ${url}`, { details: {
        status: response.status,
        body,
        headers: response.headers
      }})
    }
    const resource = await response.json() as { data: any }
    const result = mount(resource.data)
    return result as FullTransfer
  }

}
