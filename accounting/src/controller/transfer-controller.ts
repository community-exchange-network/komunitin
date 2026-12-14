import { FullAccount, InputTransfer, recordToTransfer, recordToTransferWithAccounts, FullTransfer, TransferAuthorization, TransferState, UpdateTransfer, User, userHasAccount, Transfer } from "../model";
import { badRequest, forbidden, notFound, notImplemented } from "../utils/error";
import { AbstractCurrencyController } from "./abstract-currency-controller";

import { CollectionOptions } from "../server/request";
import { Context, systemContext } from "../utils/context";
import { logger } from "../utils/logger";
import { CurrencyControllerImpl } from "./currency-controller";
import { ExternalTransferController } from "./external-transfer-controller";
import { includeRelations, whereFilter } from "./query";
import { TransfersPublicService } from "./";
import { Prisma } from "../generated/prisma/client"

export class TransferControllerImpl  extends AbstractCurrencyController implements TransfersPublicService {
  private externalTransfers: ExternalTransferController

  constructor(currencyController: CurrencyControllerImpl) {
    super(currencyController)
    this.externalTransfers = new ExternalTransferController(currencyController)
  }

  private async validateInputTransfer(data: InputTransfer) {
    // Check id. Allow for user-defined ids, but check for duplicates.
    if (data.id) {
      const existing = await this.db().transfer.findUnique({where: {
        tenantId_id: {
          id: data.id,
          tenantId: this.db().tenantId
        }
      }})
      if (existing) {
        throw badRequest(`Transfer with id ${data.id} already exists`)
      }
    }
    if (!["new", "committed"].includes(data.state)) {
      throw badRequest(`Invalid transfer state ${data.state}`)
    }
    if (data.amount <= 0) {
      throw badRequest("Transfer amount must be positive")
    }
    if (data.payer && !data.payer.id) {
      throw badRequest("Payer account id is required")
    }
    if (data.payee && !data.payee.id) {
      throw badRequest("Payee account id is required")
    }
    if (data.payer?.id === data.payee?.id) {
      throw badRequest("Payer and payee must be different")
    }
    if (data.authorization) {
      if (data.authorization.type !== "tag" || !data.authorization.value) {
        throw badRequest("Invalid authorization")
      }
    }
    // Backwards compatibility for meta field.
    if (typeof data.meta === "string") {
      data.meta = {
        description: data.meta
      }
    }
    if (!data.meta || typeof data.meta !== "object" || typeof data.meta.description !== "string") {
      throw badRequest("Transfer meta must be an object with a description string")
    }
  }

  /**
   * Check that the user is allowed to perform this transfer.
   */
  private async validateTransferAccounts(ctx: Context, user: User, data: InputTransfer)  {
    // Already throw exception if accounts not found.
    const payer = await this.accounts().getFullAccount(data.payer.id)
    const payee = await this.accounts().getFullAccount(data.payee.id)

    // Check that user is allowed to perform the transaction
    let allowed = false

    // Admins are allowed to do anything.
    if (this.users().isAdmin(user)) {
      allowed = true
    }
    // Payer may be allowed to transfer from their account.
    else if (userHasAccount(user, payer)) {
      allowed = payer.settings.allowPayments ?? this.currency().settings.defaultAllowPayments ?? false
    }
    // Payee may be allowed to receive payments.
    else if (userHasAccount(user, payee)) {
      if (data.authorization) {
        if (data.authorization.type === "tag") {
          allowed = payee.settings.allowTagPaymentRequests ?? this.currency().settings.defaultAllowTagPaymentRequests ?? false
        }
      } else {
        allowed = payee.settings.allowPaymentRequests ?? this.currency().settings.defaultAllowPaymentRequests ?? false
      }
    }
    
    if (!allowed) {
      throw forbidden("User is not allowed to create this transfer")
    }
    return {payer, payee}
  }

  async digestAuthorization(data?: TransferAuthorization) {
    if (data && data.type === "tag" && data.value) {
      return {
        type: "tag" as const,
        hash: await this.accounts().accountTagHash(data.value)
      }
    }
    return undefined
  }
  /**
   * Implements CurrencyController.createTransfer()
   */
  async createTransfer(ctx: Context, data: InputTransfer): Promise<FullTransfer> {
    await this.validateInputTransfer(data)

    // If this is an external transfer, let the specialized controller handle it.
    if (this.externalTransfers.isExternalInputTransfer(data)) {
      return await this.externalTransfers.createExternalTransfer(ctx, data)
    }

    // If this is a credit commons transfer, let the specialized controller handle it.
    if (this.currencyController.creditCommons.isCreditCommonsTransfer(data)) {
      return await this.currencyController.creditCommons.createCreditCommonsTransfer(ctx, data)
    }

    // Otherwise, this is a transfer between two accounts in this currency.
    const user = await this.users().checkUser(ctx)
    data.authorization = await this.digestAuthorization(data.authorization)

    const {payer, payee} = await this.validateTransferAccounts(ctx, user, data)

    const transfer = await this.createTransferRecord(data, payer, payee, user)

    await this.updateTransferState(transfer, data.state, user)
    return transfer
  }

  /**
   * Create the transaction in the DB with state "new".
   */
  async createTransferRecord(data: InputTransfer, payer: FullAccount, payee: FullAccount, user: User) {
    const record = await this.db().transfer.create({
      data: {
        id: data.id,
        state: "new",
        amount: data.amount,
        meta: data.meta,
        authorization: data.authorization,
        payer: { connect: { id: payer.id } },
        payee: { connect: { id: payee.id } },
        user: { connect: { tenantId_id: {
          id: user.id,
          tenantId: this.db().tenantId
        }}}
      }
    })

    const transfer = recordToTransfer(record, {payer, payee})
    return transfer
  }

  /**
   * Throw exception if the transition is not allowed.
   */
  public checkTransferTransition(transfer: FullTransfer, state: TransferState) {
    if (transfer.state == state) {
      return
    }

    if (["submitted", "pending", "failed"].includes(state)) {
      throw badRequest(`State "${state}" is only set by the system`)
    }

    // Transitions available to users:
    const transitions = {
      new: ["committed", "deleted"],
      pending: ["rejected", "committed", "deleted"],
      rejected: ["deleted"],
      failed: ["deleted"],
    }
    
    if (!(transfer.state in transitions) || !transitions[transfer.state as keyof typeof transitions].includes(state)) {
      throw badRequest(`Invalid state transition from ${transfer.state} to ${state}`)
    }
  }

  /**
   * Update the state of a transfer, hash and user atomically in the db.
   * Then trigger balance update and transfer state change events on success.
   */
  public async applyTransferState(transfer: FullTransfer, state: TransferState) {
    if (transfer.state !== state) {
      const data: Prisma.TransferUncheckedUpdateManyInput = { state, amount: transfer.amount }

      // Update hash and user if provided, as well.
      if (transfer.hash) {
        data.hash = transfer.hash
      }
      if (transfer.user) {
        data.userId = transfer.user.id
      }

      try {
        const { count } = await this.db().transfer.updateMany({
          data,
          where: {
            id: transfer.id,
            state: transfer.state
          }
        })
        if (count === 0) {
          throw badRequest("The transfer state has changed; reload it before updating")
        }
      } catch (error) {
        // (tenant, hash) unique constraint violation.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw badRequest("The payment has already been recorded")
        }
        throw error
      }
      transfer.state = state
      if (state === "committed") {
        // Only the winning transition may refresh balances, before credit changes.
        await this.updateAccountBalances(transfer)
      }
      this.currencyController.emitter.emit("transferStateChanged", transfer, this.currencyController)
    }
  }

  /**
   * Try move the transfer to the desired state. The outcome can be the desired state,
   * a different intermediate state or a failed state. If the user is not authorized to
   * perform the transition or in other error cases, an error is thrown.
   * 
   * new ?-> pending | submitted
   * pending ?-> submitted | rejected
   * rejected ?-> deleted
   * submitted -> committed | failed
   * failed ?-> deleted
   * @returns 
   */
  async updateTransferState(transfer: FullTransfer, state: TransferState, user: User) {
    // Allow identity transitions.
    if (transfer.state == state) {
      return
    }

    this.checkTransferTransition(transfer, state)

    // note that state can only be "committed", "rejected" or "deleted" at this point.

    // Trying to commit the transfer
    if (state == "committed") {
      // Cases for direct submission.
      // 1 - Admin user
      // 2 - Payer user
      // 3 - Payee user with authorized payment request.
      if (this.users().isAdmin(user)
        || userHasAccount(user, transfer.payer) 
        || (userHasAccount(user, transfer.payee) && (await this.submitPaymentRequestImmediately(transfer)))) {
        // We change the transfer user to the one finally commiting the transfer.
        transfer.user = user
        await this.applyTransferState(transfer, "submitted")
        try {
          const transaction = await this.submitTransfer(transfer, this.users().isAdmin(user))
          transfer.hash = transaction.hash
          await this.applyTransferState(transfer, "committed")
        } catch (e) {
          await this.applyTransferState(transfer, "failed")
          throw e
        }
      } else if (userHasAccount(user, transfer.payee)) {
        // Payment request pending authorization
        if (transfer.authorization) {
          await this.applyTransferState(transfer, "failed")
          throw forbidden("Invalid authorization")
        } else {
          await this.applyTransferState(transfer, "pending")
        }
      } else {
        throw forbidden("User is not allowed to commit this transfer")
      }
    }

    if (state == "rejected") { 
      if (userHasAccount(user, transfer.payer)) {
        // Update transfer user to the one rejecting the transfer.
        transfer.user = user
        await this.applyTransferState(transfer, "rejected")
      } else {
        throw forbidden("User is not allowed to reject this transfer")
      }
    }

    if (state == "deleted") {
      // Only transfer creator can delete it.
      if (this.users().isAdmin(user) || transfer.user.id == user.id) {
        await this.applyTransferState(transfer, "deleted")
      } else {
        throw forbidden("User is not allowed to delete this transfer")
      }
    }
  }

  private async submitPaymentRequestImmediately(transfer: FullTransfer) {
    // Option 1: acceptPaymentsAutomatically
    if (transfer.payer.settings.acceptPaymentsAutomatically ?? this.currency().settings.defaultAcceptPaymentsAutomatically) {
      return true
    }

    // Option 2: acceptPaymentsWhitelist
    const whitelist = transfer.payer.settings.acceptPaymentsWhitelist ?? this.currency().settings.defaultAcceptPaymentsWhitelist
    if (whitelist && whitelist.includes(transfer.payee.id)) {
      return true
    }

    // Option 3: tag authorization
    if (transfer.authorization?.type === "tag" && transfer.authorization.hash
      && (transfer.payer.settings.allowTagPayments ?? this.currency().settings.defaultAllowTagPayments)) {
      const authorizer = await this.accounts().getAccountByTag(systemContext(), transfer.authorization.hash, true)
      if (authorizer && authorizer.id === transfer.payer.id) {
        return true
      }
    }
  }

  /**
   * Update the balances of the payer and payee accounts from the ledger.
   */
  private async updateAccountBalances(transfer: FullTransfer) {
    const accounts = [transfer.payer, transfer.payee]
    await Promise.all(accounts.map(async (account) => {
      try {
        return await this.accounts().updateAccountBalance(account)
      } catch (error) {
        logger.error(
          { error, accountId: account.id, transferId: transfer.id },
          `Failed to update account balance.`
        )
      }
    }))
  }

  /**
   * Submit a transfer to the ledger. Both payer and payee must be local.
   */
  private async submitTransfer(transfer: FullTransfer, admin = false) {
    const ledgerPayer = await this.currencyController.ledger.getAccount(transfer.payer.key)
    const transaction = await ledgerPayer.pay({
      payeePublicKey: transfer.payee.key,
      amount: this.currencyController.toStringAmount(transfer.amount),
    }, {
      sponsor: await this.keys().sponsorKey(),
      account: await (admin ? this.keys().adminKey() : this.keys().retrieveKey(transfer.payer.key))
    })

    return transaction
  }

  private async loadTransferWhere(where: {id?: string, hash?: string}) {
    // We first get the transfer and later check if the user is allowed to access it.
    const record = await this.db().transfer.findUnique({
      where: {
        ...(where.id ? {tenantId_id: {
          id: where.id,
          tenantId: this.db().tenantId
        }}: undefined),
        ...(where.hash ? { tenantId_hash: {
          hash: where.hash,
          tenantId: this.db().tenantId
        }} : undefined)
      } as any,
      include: {
        payer: {
          include: { users: { include: { user: true } } }
        },
        payee: {
          include: { users: { include: { user: true } } }
        },
        externalTransfer: {
          include: {
            externalPayer: true,
            externalPayee: true
          }
        }
      }
    })
    if (!record) {
      throw notFound(`Transfer ${where.id ?? where.hash} not found`)
    }

    const transfer = recordToTransferWithAccounts(record, this.currency())
    
    return transfer
  }

  private async checkTransferAccess(ctx: Context, transfer: FullTransfer) {
    // Transfers can be accessed by admin and by involved parties.
    if (ctx.type === "external") {
      // External users have access to the transfers they are involved in.
      if (!(ctx.accountKey === transfer.externalPayee?.resource.key || ctx.accountKey === transfer.externalPayer?.resource.key)) {
        throw forbidden("User is not allowed to access this transfer")
      }
    } else {
      const user = await this.users().checkUser(ctx)
      if (!(this.users().isAdmin(user) || userHasAccount(user, transfer.payer) || userHasAccount(user, transfer.payee))) {
        throw forbidden("User is not allowed to access this transfer")
      }
    }
  }

  public async getTransfer(ctx: Context, id: string): Promise<Transfer> {
    const transfer = await this.getFullTransfer(ctx, id)
    await this.checkTransferAccess(ctx, transfer)
    const user = await this.users().getUser(ctx)
    return this.filterTransfer(user, transfer)
  }

  filterTransfer(user: User | undefined, transfer: FullTransfer): Transfer {
    const filteredTransfer: Transfer = {
      ...transfer,
      payer: this.accounts().filterAccount(user, transfer.payer),
      payee: this.accounts().filterAccount(user, transfer.payee),
    }
    return filteredTransfer
  }

  /**
   * Implements getTransfer()
   */
  public async getFullTransfer(ctx: Context, id: string): Promise<FullTransfer> {
    return await this.loadTransferWhere({id})
  }

  /**
   * Implements {@link CurrencyController.getTransferByHash}
   */
  /*public async getFullTransferByHash(ctx: Context, hash: string): Promise<FullTransfer> {
    return await this.loadTransferWhere(ctx, {hash})
  }*/

  public async getTransfers(ctx: Context, params: CollectionOptions): Promise<Transfer[]> {
    const transfers = await this.getFullTransfers(ctx, params)
    const user = await this.users().getUser(ctx)
    return transfers.map(t => this.filterTransfer(user, t))
  }

  public async getFullTransfers(ctx: Context, params: CollectionOptions): Promise<FullTransfer[]> {
    const user = await this.users().checkUser(ctx)

    const {account, from, to, search, ...filters} = params.filters
    const where = whereFilter(filters)
    // Special account filter.
    if (account !== undefined) {
      where.OR = [
        { payer: { id: account } },
        { payee: { id: account } }
      ]
    }
    // Date range filter on updated field.
    if (from || to) {
      where.updated = {}
      if (from && typeof from === "string") {
        where.updated.gte = new Date(from)
      }
      if (to && typeof to === "string") {
        where.updated.lte = new Date(to)
      }
    }
    
    // Regular users can only see transfers where they are involved.
    if (!this.users().isAdmin(user)) {
      where.AND = {
        OR: [
          { payer: { users: { some : { user : { id: user.id } } } } },
          { payee: { users: { some : { user : { id: user.id } } } } },
        ]
      }
    }
    // Add search filter if provided.
    if (search) {
      where.meta = {
        path: ["description"],
        string_contains: search,
        mode: "insensitive"
        // This is only supported from prisma 6.4 onwards
      }
    }
    // default state filter.
    if (!where.state) {
      where.state = { not: "deleted" }
    }

    const include = includeRelations(params.include)

    // Currency is defined as a transfer relationship in API model
    // but not in DB.
    if (include?.currency) {
      delete include.currency
    }

    const records = await this.db().transfer.findMany({
      where,
      orderBy: [{ [params.sort.field]: params.sort.order }, { id: "asc" }],
      include: {
        ...include,
        // always include accounts.
        payer: {
          include: { users: { include: { user: true } } }
        },
        payee: {
          include: { users: { include: { user: true } } }
        },
        // and external transfer if it exists.
        externalTransfer: {
          include: {
            externalPayer: true,
            externalPayee: true
          }
        }
      },
      skip: params.pagination.cursor,
      take: params.pagination.size,
    }) 

    const transfers = records
      .map(r => recordToTransferWithAccounts(r, this.currency()))

    return transfers
  }
    

  /**
   * Implements {@link CurrencyController.updateTransfer}
   */
  public async updateTransfer(ctx: Context, data: UpdateTransfer): Promise<FullTransfer> {
    const transfer = await this.getFullTransfer(ctx, data.id)
    await this.checkTransferAccess(ctx, transfer)
    return this.updateLoadedTransfer(ctx, data, transfer)
  }

  private async updateLoadedTransfer(ctx: Context, data: UpdateTransfer, transfer: FullTransfer) {
    // If this is an external transfer, let the specialized controller handle it.
    if (this.externalTransfers.isExternalTransfer(transfer)) {
      return this.externalTransfers.updateExternalTransfer(ctx, data, transfer)
    }

    // If this is a credit commons transfer, let the specialized controller handle it.
    if (this.currencyController.creditCommons.isCreditCommonsTransfer(transfer)) {
      throw notImplemented("Credit commons transfers cannot be updated yet")
    }

    const user = await this.users().checkUser(ctx)

    // Update transfer attributes, if still not submitted.
    if (transfer.state === "new") {
      // New transfers can be updated by its creator.
      if (transfer.user.id !== user.id) {
        throw forbidden("User is not allowed to update this transfer")
      }
      if (data.amount !== undefined && data.amount <= 0) {
        throw badRequest("Transfer amount must be positive")
      }
      if (data.payer !== undefined && data.payer.id !== transfer.payer.id) {
        // Only admin can change transfer payer.
        if (user.id !== this.currency().admin.id) {
          throw forbidden("User is not allowed to change payer")
        }
        // Throw if not found
        transfer.payer = await this.accounts().getFullAccount(data.payer.id)
      }
      if (data.payee !== undefined && data.payee.id !== transfer.payee.id) {
        transfer.payee = await this.accounts().getFullAccount(data.payee.id)
      }
      const record = await this.db().transfer.update({
        data: {
          amount: data.amount,
          meta: data.meta,
          payer: { connect: { id: transfer.payer.id } },
          payee: { connect: { id: transfer.payee.id } }
        },
        where: { tenantId_id: {
          id: transfer.id,
          tenantId: this.db().tenantId
        }}
      })
      transfer = recordToTransfer(record, {payer: transfer.payer, payee: transfer.payee})
    }

    // Update state
    if (data.state !== undefined ) {
      await this.updateTransferState(transfer, data.state, user)
    }

    return transfer
  }

  public async deleteTransfer(ctx: Context, id: string): Promise<void> {
    const user = await this.users().checkUser(ctx)
    const transfer = await this.getFullTransfer(ctx, id)
    await this.updateTransferState(transfer, "deleted", user)
  }

  async acceptPendingTransfers(ctx: Context) {
    // Select the whole batch before committing so pagination offsets stay stable.
    const batch = await this.pendingTransfersToAccept(ctx, 100)
    for (const transfer of batch) {
      await this.updateLoadedTransfer(ctx, { id: transfer.id, state: "committed" }, transfer)
    }
  }

  private async canAcceptPendingTransfer(transfer: FullTransfer, expired: boolean) {
    // The payer may have changed automatic acceptance or their whitelist.
    return expired || await this.submitPaymentRequestImmediately(transfer)
  }

  private async pendingTransfersToAccept(ctx: Context, limit: number) {
    const defaultDelay = this.currency().settings.defaultAcceptPaymentsAfter
    const batch: FullTransfer[] = []
    let cursor = 0
    let hasMore = true
    while (hasMore && batch.length < limit) {
      const transfers = await this.getFullTransfers(ctx, {
        filters: { state: "pending" },
        include: ["payer", "payee"],
        sort: { field: "updated", order: "asc" },
        pagination: { cursor, size: limit }
      })
      cursor += transfers.length
      hasMore = transfers.length === limit

      for (const transfer of transfers) {
        const delay = transfer.payer.settings.acceptPaymentsAfter ?? defaultDelay
        const expired = !!delay && transfer.updated.getTime() + delay * 1000 < Date.now()
        const accept = this.externalTransfers.isExternalTransfer(transfer)
          ? this.externalTransfers.canAcceptPendingTransfer(transfer, expired)
          : await this.canAcceptPendingTransfer(transfer, expired)
        if (accept) {
          batch.push(transfer)
          if (batch.length === limit) break
        }
      }
    }
    return batch
  }

  async createMultipleTransfers(ctx: Context, transfers: InputTransfer[]): Promise<FullTransfer[]> {
    // Multiple transfers are only allowed for logged in users.
    await this.users().checkUser(ctx)
    // We trigger all transfers in parallel. The ledger driver will handle the
    // batching of the transactions
    const createdTransfers = await Promise.allSettled(transfers.map(async (data) => {
      try {
        const transfer = await this.createTransfer(ctx, data)
        return transfer
      } catch (e) {
        // Log errors without waiting for all tasks to finish.
        logger.error(e)
        throw e
      }
    }))
    // Return transfers that were successfully created.
    return createdTransfers.filter(t => t.status === "fulfilled").map((t) => (t as PromiseFulfilledResult<FullTransfer>).value)
  }

}
