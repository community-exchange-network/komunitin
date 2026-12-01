import { AccountKind, type AccountTag, type Prisma } from "../generated/prisma/client"
import { type Account, type AccountRecord, type AccountSettings, AccountStatus, type AccountWithStats, type FullAccount, type InputAccount, recordToAccount, type Tag, type UpdateAccount, type User, userHasAccount } from "../model";
import { CollectionOptions, CsvCollectionOptions, StatsField } from "../server/request";
import { Context, systemContext } from "../utils/context";
import { deriveKey, exportKey } from "../utils/crypto";
import { badRequest, forbidden, notFound, unauthorized } from "../utils/error";
import { WithRequired } from "../utils/types";
import { AbstractCurrencyController } from "./abstract-currency-controller";
import { AccountsService } from "./api";
import { CurrencyControllerImpl } from "./currency-controller";
import type { TenantPrismaClient } from "./multitenant";
import { whereFilter } from "./query";


export class AccountControllerImpl extends AbstractCurrencyController implements AccountsService {
  constructor (readonly currencyController: CurrencyControllerImpl) {
    super(currencyController)
  }

  public async createAccount(ctx: Context, account: InputAccount) {
    // Only the currency owner can create accounts (by now).
    const admin = await this.users().checkAdmin(ctx)
    // Account owner: provided in input or current user.
    const userIds = account.users?.map(u => u.id) ?? [admin.id]

    // Find next free account code.
    let code = account.code
    if (code) {
      await this.checkFreeCode(code)
    } else {
      code = await this.getFreeCode()
    }

    if (account.status && account.status !== AccountStatus.Active) {
      throw badRequest(`Account status must be ${AccountStatus.Active} when creating an account`)
    }
    // Create account in ledger with default credit limit & max balance.
    const maximumBalance = account.maximumBalance ?? this.currency().settings.defaultInitialMaximumBalance
    const creditLimit = account.creditLimit ?? this.currency().settings.defaultInitialCreditLimit

    // get required keys from DB.
    const keys = {
      issuer: await this.keys().issuerKey(),
      credit: creditLimit > 0 ? await this.keys().creditKey() : undefined,
      sponsor: await this.keys().sponsorKey()
    }
    
    const ledgerOptions = {
      initialCredit: this.currencyController.toStringAmount(creditLimit),
      maximumBalance: maximumBalance ? this.currencyController.toStringAmount(maximumBalance + creditLimit) : undefined
    }
    const {key} = await this.currencyController.ledger.createAccount(ledgerOptions, keys)
    // Store key
    const keyId = await this.keys().storeKey(key)
    // Store account in DB
    const record = await this.db().account.create({
      data: {
        id: account.id,
        code,
        kind: account.kind ?? AccountKind.user,
        status: AccountStatus.Active,
        // Initialize ledger values with what we have just created.
        creditLimit,
        maximumBalance: maximumBalance ? maximumBalance : null,
        balance: 0,

        // Initialize some account settings (others will be taken from currency settings if not set)
        settings: {
          acceptPaymentsAutomatically: this.currency().settings.defaultAcceptPaymentsAutomatically,
          acceptPaymentsWhitelist: this.currency().settings.defaultAcceptPaymentsWhitelist,
        },

        currency: { connect: { id: this.currency().id } },
        key: { connect: { id: keyId } },
        users: {
          create: userIds.map(id => ({
            user: {
              connectOrCreate: {
                where: { 
                  tenantId_id: {
                    id,
                    tenantId: this.db().tenantId
                  }  
                },
                create: { id }
              }
            }
          }))
        }
      },
    })
    return this.getAccount(ctx, record.id)
  }

  async updateAccount(ctx: Context, data: UpdateAccount): Promise<Account> {
    const account = await this.getFullAccount(data.id, false)
    const user = await this.users().checkUser(ctx)

    // Only admins or account owners can update accounts.
    // Users can't update own accounts if suspended or deleted.
    if (!(this.users().isAdmin(user) || 
      (userHasAccount(user, account) && ![AccountStatus.Suspended, AccountStatus.Deleted].includes(account.status))
    )) {
      throw forbidden("User is not allowed to update this account")
    }
    // Only admins can update certain fields.
    if (data.code !== undefined || data.creditLimit !== undefined || data.maximumBalance !== undefined || data.users !== undefined || data.status === AccountStatus.Suspended) {
      await this.users().checkAdmin(ctx)
    }

    const isDisabledOrSuspended = (status: AccountStatus) => [AccountStatus.Disabled, AccountStatus.Suspended].includes(status)
    // Ensure the currency has the disabled accounts pool created. Do it outside the main transaction.
    if (data.status !== undefined && account.status === AccountStatus.Active && isDisabledOrSuspended(data.status)) {
      await this.currencyController.createDisabledAccountsPool()      // Ensure the currency has the disabled accounts pool created.
    }

    // Check code availability before entering the transaction. DB unique constraint still enforces correctness.
    if (data.code && data.code !== account.code) {
      await this.checkFreeCode(data.code)
    }

    // Update the non-ledger fields first, so in case of failure we don't have changes in the ledger.
    const updateData: Prisma.AccountUpdateInput = {}
    if (data.code !== undefined && data.code !== account.code) {
      updateData.code = data.code
    }

    if (data.users !== undefined) {
      const newUserIds = data.users.map(u => u.id)
      const currentUserIds = account.users?.map(u => u.id) || []

      const usersToAdd = newUserIds.filter(id => !currentUserIds.includes(id))
      const usersToRemove = currentUserIds.filter(id => !newUserIds.includes(id))

      if (usersToAdd.length || usersToRemove.length) {
        const userOperations = {} as Prisma.AccountUpdateInput['users']
        if (usersToRemove.length) {
          userOperations!.deleteMany = {
            userId: { in: usersToRemove },
            tenantId: this.db().tenantId
          }
        }
        if (usersToAdd.length) {
          userOperations!.create = usersToAdd.map(id => ({
            user: {
              connectOrCreate: {
                where: {
                  tenantId_id: {
                    id,
                    tenantId: this.db().tenantId
                  }
                },
                create: { id }
              }
            }
          }))
        }
        updateData.users = userOperations
      }
    }

    if (Object.keys(updateData).length) {
      await this.db().account.update({
        data: updateData,
        where: { id: account.id },
      })
    }

    // Wrap the updates involving the ledger in a transaction to ensure consistency 
    // between ledger and DB.
    await this.db().transaction(async (tx) => {
      // get the critical data for the update with a "FOR UPDATE" lock.
      const [record] = await tx.$queryRaw`SELECT * FROM "Account" WHERE id = ${data.id} FOR UPDATE` as AccountRecord[]
      const lockedAccount = recordToAccount(record, this.currency())
      const { creditLimit, maximumBalance, balance, status } = lockedAccount

      if (data.status && data.status !== status) {
        if (status === AccountStatus.Active && isDisabledOrSuspended(data.status)) {
          // Disable account. Already checked admin access for suspended status.
          const ledgerAccount = await this.currencyController.ledger.getAccount(account.key)
          await ledgerAccount.disable({
            admin: await this.keys().adminKey(),
            sponsor: await this.keys().sponsorKey()
          })
        } else if ([AccountStatus.Disabled, AccountStatus.Suspended].includes(status) && data.status === AccountStatus.Active) {
          // Don't need to check admin access again, since only admins can update suspended accounts.
          
          await this.currencyController.ledger.enableAccount({
            balance: this.currencyController.toStringAmount(balance + creditLimit),
            credit: this.currencyController.toStringAmount(creditLimit),
            maximumBalance: maximumBalance 
              ? this.currencyController.toStringAmount(maximumBalance + creditLimit) 
              : undefined,
          }, {
            account: await this.keys().retrieveKey(account.key),
            issuer: await this.keys().issuerKey(),
            disabledAccountsPool: await this.keys().retrieveKey(this.currency().keys.disabledAccountsPool!),
            sponsor: await this.keys().sponsorKey()
          })
        } else if (status === AccountStatus.Disabled && data.status === AccountStatus.Suspended) {
          // Already checked admin access for suspended status.
        } else if (status === AccountStatus.Suspended && data.status === AccountStatus.Disabled) {
          // Don't need to check admin access again, since only admins can update suspended accounts.
        } else {
          throw badRequest(`Invalid status change from ${status} to ${data.status}`)
        }
      }

      // Update maximum balance, either on maximum balance or credit limit change.
      const newMaxBalance = data.maximumBalance !== undefined ? data.maximumBalance : maximumBalance
      const newCreditLimit = data.creditLimit !== undefined ? data.creditLimit as number: creditLimit
      if ((newMaxBalance !== maximumBalance) || (newMaxBalance && newCreditLimit !== creditLimit)) {
        if (isDisabledOrSuspended(status)) {
          throw badRequest("Cannot update maximum balance of disabled or suspended accounts. Enable the account first.")
        }
        if (status === AccountStatus.Active) {
          const ledgerAccount = await this.currencyController.ledger.getAccount(account.key)
          const ledgerMaximumBalance = newMaxBalance 
            ? this.currencyController.toStringAmount(newMaxBalance + newCreditLimit)
            : undefined // no limit
            
          await ledgerAccount.updateMaximumBalance(ledgerMaximumBalance, {
            sponsor: await this.keys().sponsorKey(),
            // Note that we can't sign with the admin key because this logic is used also for the
            // external trader account, which does not have the admin key as signer.
            account: await this.keys().retrieveKey(account.key)
          })
        }
      }

      // Update credit limit
      if (newCreditLimit !== creditLimit) {
        if (isDisabledOrSuspended(status)) {
          throw badRequest("Cannot update credit limit of disabled or suspended accounts. Enable the account first.")
        } 
        if (status === AccountStatus.Active) {
          const ledgerAccount = await this.currencyController.ledger.getAccount(account.key)

          await ledgerAccount.updateCredit({
            newCredit: this.currencyController.toStringAmount(newCreditLimit),
            currentCredit: this.currencyController.toStringAmount(creditLimit)
          }, {
            sponsor: await this.keys().sponsorKey(),
            credit: newCreditLimit > creditLimit ? await this.keys().creditKey() : undefined,
            issuer: newCreditLimit > creditLimit ? await this.keys().issuerKey() : undefined,
            account: newCreditLimit < creditLimit ? await this.keys().retrieveKey(account.key) : undefined
          })
        }
      }

      const updateData: Prisma.AccountUpdateInput = {}

      if (data.creditLimit !== undefined && data.creditLimit !== creditLimit) {
        updateData.creditLimit = data.creditLimit
      }
      if (data.maximumBalance !== undefined && data.maximumBalance !== maximumBalance) {
        updateData.maximumBalance = data.maximumBalance === false ? null : data.maximumBalance
      }
      if (data.status && data.status !== status) {
        updateData.status = data.status
      }
      // Update account in DB once, only if there are actual changes.
      if (Object.keys(updateData).length) {
        await tx.account.update({
          data: updateData,
          where: { id: account.id },
        })
      }
    }, { timeout: 60000 }) // End of transaction

    return this.getAccount(ctx, account.id)
  }

  filterAccount(user: User|undefined, account: FullAccount): Account {
    // Check if the balance should be hidden.
    const accountHideBalance = (account.settings.hideBalance ?? this.currency().settings.defaultHideBalance) ?? false
    if (!user || (accountHideBalance && !this.users().isAdmin(user) && !userHasAccount(user, account))) {
      // Hide balance for non-admin users.
      return {
        ...account,
        balance: undefined,
        creditLimit: undefined,
        maximumBalance: undefined, 
      }
    }
    return account
  }

  async getAccountBy(ctx: Context, field: "id"|"code"|"keyId", value: string): Promise<FullAccount | undefined> {
    const record = await this.db().account.findUnique({
      where: { 
        id: field === "id" ? value : undefined,
        code: field === "code" ? value : undefined,
        keyId: field === "keyId" ? value : undefined,
        status: "active",
      },
    })
    if (!record) {
      return undefined
    }
    return recordToAccount(record, this.currency())
  }

  async getAccount(ctx: Context, id: string): Promise<Account> {
    const account = await this.getFullAccount(id, false)
    // Filter account for the current user.
    const user = await this.users().getUser(ctx)
    return this.filterAccount(user, account)
  }

  /**
   * Returns a fully loaded account object for internal use.
   * 
   * @param id Account id
   * @param checkActive If true (default) and asking for a disabled account 
   * it will throw a forbidden error
   */
  async getFullAccount(id: string, checkActive: boolean = true): Promise<WithRequired<FullAccount, "users">> {
    const record = await this.getAccountRecord(id)
    if (checkActive && record.status !== AccountStatus.Active) {
      throw forbidden(`Account id ${id} is not active`)
    }

    return recordToAccount(record, this.currency()) as WithRequired<FullAccount, "users">
  }

  private async getAccountRecord(id: string, db: TenantPrismaClient | Prisma.TransactionClient = this.db()) {
    const record = await db.account.findUnique({
      where: { 
        id,
        status: { not: AccountStatus.Deleted }
      },
      include: { 
        users: { include: { user: true } },
        tags: true
      }
    })
    
    if (!record) {
      throw notFound(`Account id ${id} not found in currency ${this.currency().code}`)
    }

    return record
  }

  /**
   * Implements {@link CurrencyController#getAccountByCode}
   */
  async getAccountByCode(ctx: Context, code: string): Promise<FullAccount|undefined> {
    // Anonymous users can access this endpoint.
    return this.getAccountBy(ctx, "code", code)
  }

  /**
   * Implements {@link CurrencyController.getAccountByKey}
   */
  async getAccountByKey(ctx: Context, key: string): Promise<FullAccount | undefined> {
    await this.users().checkUser(ctx)
    return this.getAccountBy(ctx, "keyId", key)
  }

  async getAccountByTag(ctx: Context, tag: string, hashed = false): Promise<FullAccount|undefined> {
    const hash = hashed ? tag : await this.accountTagHash(tag)
    const record = await this.db().accountTag.findUnique({
      where: { tenantId_hash: { tenantId: this.db().tenantId, hash } },
      include: {
        account: { include: { users: { include: { user: true } } } }
      }
    })
    if (!record || record.account.status !== "active") {
      return undefined
    }
    return recordToAccount(record.account, this.currency())
  }

  async getAccountsTransferStats(ctx: Context, fields: StatsField[], accountIds: string[]): Promise<Record<string, Record<string, number>>> {
    const valuesByAccount: Record<string, Record<string, number>> = {}
    for (const { field, params } of fields) {
      const stats = await this.currencyController.stats.getAccountsTransfers(ctx, params, accountIds)
      for (const [accountId, value] of Object.entries(stats.values)) {
        valuesByAccount[accountId] = {
          ...valuesByAccount[accountId],
          [field]: value
        }
      }
    }
    return valuesByAccount
  }

  async getAccountsWithStats(ctx: Context, params: CsvCollectionOptions): Promise<AccountWithStats[]> {
    const accounts = await this.getAccounts(ctx, params)
    const statsFields = params.statsFields
    if (statsFields.length === 0 || accounts.length === 0) {
      return accounts
    }

    const statsByAccount = await this.getAccountsTransferStats(ctx, statsFields, accounts.map(account => account.id))

    return accounts.map(account => ({
      ...account,
      stats: Object.fromEntries(
        statsFields.map(({ field }) => [field, statsByAccount[account.id]?.[field] ?? 0])
      )
    }))
  }

  async getAccounts(ctx: Context, params: CollectionOptions): Promise<Account[]> {
    const filter = whereFilter(params.filters)
    // Anonymous users can access this endpoint if they provide an single id, code or tag filter. 
    const isSingleCode = typeof filter.code === 'string'
    const isSingleTag = (typeof params.filters?.tag === 'string')
    const isSingleId = typeof filter.id === 'string'
    
    const allowAnonymous = isSingleCode || isSingleTag || isSingleId

    if (!allowAnonymous) {
      if (ctx.type === "anonymous") {
        throw unauthorized("No anonymous access allowed")
      } else {
        await this.users().checkUser(ctx)
      }
    }

    if (!isSingleTag && params.filters.tag) {
      throw badRequest("Only one tag filter allowed")
    }

    if (isSingleTag) {
      const account = await this.getAccountByTag(ctx, params.filters.tag as string) 
      const user = await this.users().getUser(ctx)
      return account ? [this.filterAccount(user, account)] : []
    }
    
    // Default to active user accounts if no explicit filter is defined.
    if (!filter.id && !filter.code && !filter.tag) {
      if (!filter.status) {
        filter.status = AccountStatus.Active
      }
      if (!filter.kind) {
        filter.kind = AccountKind.user
      }
    }
    
    const records = await this.db().account.findMany({
      where: {
        currencyId: this.currency().id,
        ...filter,
      },
      include: {
        users: { include: { user: true } },
      },
      orderBy: {
        [params.sort.field]: params.sort.order
      },
      skip: params.pagination.cursor,
      take: params.pagination.size,
    })
    const user = await this.users().getUser(ctx)
    return records
      .map(r => recordToAccount(r, this.currency()))
      .map(account => this.filterAccount(user, account))
  }

  async deleteAccount(ctx: Context, id: string): Promise<void> {
    const user = await this.users().checkUser(ctx)
    const account = await this.getFullAccount(id, false)
    if (!(this.users().isAdmin(user) || userHasAccount(user, account))) {
      throw forbidden("User is not allowed to delete this account")
    }
    if (account.status === AccountStatus.Deleted) {
      throw badRequest("Account is already deleted")
    }
    if (account.balance != 0) {
      throw badRequest("Account balance must be zero to delete account")
    }

    if (account.status === AccountStatus.Active) {
      const ledgerAccount = await this.currencyController.ledger.getAccount(account.key)
      // Delete account in ledger
      await ledgerAccount.delete({
        sponsor: await this.keys().sponsorKey(),
        admin: await this.keys().adminKey()
      })

    } else if (account.status === AccountStatus.Suspended || account.status === AccountStatus.Disabled) {
      // in this case there is no account in the ledger, but the pool has the balance for the 
      // credit limit of the disabled account (since we've already check it has balance = 0).
      const pool = await this.currencyController.ledger.getAccount(this.currency().keys.disabledAccountsPool!)
      await pool.pay({
        payeePublicKey: this.currency().keys.credit,
        amount: this.currencyController.toStringAmount(account.creditLimit),
      }, {
        account: await this.keys().retrieveKey(this.currency().keys.disabledAccountsPool!),
        sponsor: await this.keys().sponsorKey(),
      })
    }

    await this.db().account.update({
      where: { id },
      data: {
        status: AccountStatus.Deleted,
        tags: { deleteMany: {} }
      }
    })
  }
  
  private async getFreeCode() {
    // We look for the maximum code of type "CODE1234", so we can have other codes ("CODESpecial").
    // Code numbers can have any length but are zero-padded until 4 digits.
    const pattern = `${this.currency().code}[0-9]+`
    const [{max}] = await this.db().$queryRaw`SELECT MAX(substring(code from 5)::int) as max FROM "Account" WHERE code ~ ${pattern}` as [{max: number|null}]
    const codeNum = (max !== null) ? max + 1 : 0
    const code = this.currency().code + String(codeNum).padStart(4, "0")
    return code
  }

  private async checkFreeCode(code: string) {
    if (!code.startsWith(this.currency().code)) {
      throw badRequest(`Code must start with ${this.currency().code}`)
    }
    const existing = await this.getAccountByCode(systemContext(), code)
    if (existing) {
      throw badRequest(`Code ${code} is already in use`)
    }
  }

  /**
   * Implements {@link CurrencyController.getAccountSettings}
   */
  public async getAccountSettings(ctx: Context, id: string): Promise<AccountSettings> {
    const user = await this.users().checkUser(ctx)
    const account = await this.getFullAccount(id, false)
    if (!this.users().isAdmin(user) && !userHasAccount(user, account)) {
      throw forbidden("User is not allowed to access this account settings")
    }
    return {
      id: account.id,
      ...account.settings
    }
  }

  public async updateAccountSettings(ctx: Context, settings: AccountSettings): Promise<AccountSettings> {
    const user = await this.users().checkUser(ctx)
    const id = settings.id!
    return this.db().transaction(async tx => {
      // Serialize patches before reading the settings JSON and the account's tag list.
      await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${id} FOR UPDATE`
      const record = await this.getAccountRecord(id, tx)
      const isAdmin = this.users().isAdmin(user)
      if (!isAdmin && !userHasAccount(user, record)) {
        throw forbidden("User is not allowed to update this account settings")
      }

      const current = (record.settings ?? {}) as Prisma.JsonObject
      const changes = Object.entries(settings).filter(([key, value]) =>
        !["id", "type", "tags"].includes(key) && value !== undefined
      )
      const userSettings = [
        "acceptPaymentsAutomatically",
        "acceptPaymentsWhitelist",
        "acceptExternalPaymentsAutomatically"
      ]
      for (const [key, value] of changes) {
        if (!isAdmin && !userSettings.includes(key) && current[key] !== value) {
          throw forbidden(`User is not allowed to update setting ${key}`)
        }
      }

      const merged = { ...current, ...Object.fromEntries(changes) }
      // Delete null entries.
      const json = Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== null))

      if (settings.tags) {
        await this.updateAccountTags(tx, id, record.tags, settings.tags)
      }
      const updated = await tx.account.update({
        where: { id },
        data: changes.length ? { settings: json } : {},
        include: { tags: true },
      })
      return recordToAccount(updated, this.currency()).settings
    })
  }

  private async updateAccountTags(tx: Prisma.TransactionClient, accountId: string, saved: AccountTag[], tags: Tag[]) {
    const savedHashes = new Map(saved.map(tag => [tag.id, tag.hash]))
    const ids = tags.flatMap(tag => tag.id ? [tag.id] : [])
    if (ids.some(id => !savedHashes.has(id))) {
      throw forbidden("Tag does not belong to this account")
    }

    const names = tags.map(tag => tag.name)
    if (new Set(names).size !== names.length || new Set(ids).size !== ids.length) {
      throw badRequest("Repeated tag")
    }
    const namesByHash = new Map<string, string>()
    for (const { id, name, value } of tags) {
      // A scan identifies a physical tag. A saved ID supplies its hash when editing without a scan.
      const hash = value ? await this.accountTagHash(value) : id && savedHashes.get(id)
      if (!name || !hash) {
        throw badRequest("Tag name and value or id are required")
      }
      if (namesByHash.has(hash)) {
        throw badRequest("Repeated tag")
      }
      namesByHash.set(hash, name)
    }

    await tx.accountTag.deleteMany({ where: { accountId, hash: { notIn: [...namesByHash.keys()] } } })
    for (const tag of saved) {
      const name = namesByHash.get(tag.hash)
      if (name && name !== tag.name) {
        await tx.accountTag.update({ where: { id: tag.id }, data: { name } })
      }
      namesByHash.delete(tag.hash)
    }

    // Only newly scanned tags remain.
    const data = Array.from(namesByHash, ([hash, name]) => ({ accountId, hash, name }))
    try {
      await tx.accountTag.createMany({ data })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw badRequest("Tag is already in use")
      }
      throw error
    }
  }

  async updateAccountBalance(account: FullAccount): Promise<void> {
    const ledgerAccount = await this.currencyController.ledger.getAccount(account.key)
    account.balance = this.currencyController.toIntegerAmount(ledgerAccount.balance())
      - account.creditLimit
    await this.db().account.update({
      data: { balance: account.balance },
      where: { id: account.id }
    })
  }

  /**
   * Hash the scanned value deterministically so the tag can be looked up later.
   */
  async accountTagHash(value: string) {
    const key = await deriveKey(value, "komunitin.org")
    return exportKey(key)
  }

}
