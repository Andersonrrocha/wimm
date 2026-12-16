import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  ImportBatchFormat,
  SourceType,
  type ImportParserWarning,
  type ImportPreviewResponse,
  type OpenCardBillsResponse,
  type PluggyAccountType,
  type PluggyStatusResponse,
} from '@wimm/shared'
import { AiKeyCrypto } from '../../ai/ai-key-crypto'
import { PrismaService } from '../../prisma/prisma.service'
import { ImportsService } from '../imports.service'
import {
  PluggyApiError,
  PluggyClient,
  PluggyCredentialsError,
  PluggyItemNotFoundError,
  type FetchLike,
  type PluggyCredentials,
  type PluggyItem,
} from './pluggy-client'
import { mapPluggyTransactions } from './pluggy-mapping.util'
import { computeOpenCardBill } from './open-card-bill.util'

/** Injection token for the `fetch` the Pluggy client uses (a fake in tests). */
export const PLUGGY_FETCH = Symbol('PLUGGY_FETCH')

/** What Pluggy reports once the yearly Meu Pluggy authorization lapses. */
export const PLUGGY_AUTHORIZATION_EXPIRED = 'USER_AUTHORIZATION_EXPIRED'

export const DEFAULT_SYNC_DAYS = 90

/**
 * How far back the open-bill read starts. Covers every purchase since the
 * last closing (at most one cycle) with margin; pre-posted installments are
 * dated on future closings, so they are after it anyway.
 */
export const OPEN_BILL_LOOKBACK_DAYS = 62

const MAX_IMPORT_ROWS = 10_000

function isAuthorizationExpired(item: {
  status: string | null
  errorCode: string | null
}): boolean {
  return (
    item.errorCode === PLUGGY_AUTHORIZATION_EXPIRED ||
    item.status === PLUGGY_AUTHORIZATION_EXPIRED
  )
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/**
 * Meu Pluggy as an import source. The user's own Pluggy credentials (stored
 * encrypted like the BYOK AI key), the items they copied from the Meu Pluggy
 * dashboard, and which WIMM source each Pluggy account imports into.
 *
 * A sync is a preview, exactly like a file: it returns an
 * `ImportPreviewResponse` the user reviews, and nothing is stored until the
 * regular `POST /imports/commit` (format `PLUGGY`).
 */
@Injectable()
export class PluggySyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: AiKeyCrypto,
    private readonly imports: ImportsService,
    @Inject(PLUGGY_FETCH) private readonly fetchImpl: FetchLike,
  ) {}

  async status(userId: string): Promise<PluggyStatusResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pluggyCredentialsEncrypted: true },
    })
    const items = await this.prisma.pluggyItem.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: { accounts: { orderBy: { createdAt: 'asc' } } },
    })
    const stored = user?.pluggyCredentialsEncrypted ?? null
    return {
      configured: stored !== null && this.crypto.canDecrypt(stored),
      items: items.map((i) => ({
        id: i.id,
        itemId: i.itemId,
        connectorName: i.connectorName,
        status: i.status,
        errorCode: i.errorCode,
        authorizationExpired: isAuthorizationExpired(i),
        checkedAt: i.checkedAt ? i.checkedAt.toISOString() : null,
        accounts: i.accounts.map((a) => ({
          id: a.id,
          type: a.type as PluggyAccountType,
          name: a.name,
          currencyCode: a.currencyCode,
          sourceId: a.sourceId,
        })),
      })),
    }
  }

  /** Checks the credentials against Pluggy before storing them. */
  async saveCredentials(
    userId: string,
    credentials: PluggyCredentials,
  ): Promise<PluggyStatusResponse> {
    await this.call(() => new PluggyClient(credentials, this.fetchImpl).authenticate())
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        pluggyCredentialsEncrypted: this.crypto.encrypt(JSON.stringify(credentials)),
      },
    })
    return this.status(userId)
  }

  async clearCredentials(userId: string): Promise<PluggyStatusResponse> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { pluggyCredentialsEncrypted: null },
    })
    return this.status(userId)
  }

  /** Adds (or re-checks) an item and its accounts. */
  async addItem(userId: string, itemId: string): Promise<PluggyStatusResponse> {
    const client = await this.clientFor(userId)
    await this.refreshItem(userId, client, itemId.trim())
    return this.status(userId)
  }

  async recheckItem(userId: string, id: string): Promise<PluggyStatusResponse> {
    const item = await this.prisma.pluggyItem.findFirst({ where: { id, userId } })
    if (!item) throw new NotFoundException('Bank connection not found')
    const client = await this.clientFor(userId)
    await this.refreshItem(userId, client, item.itemId)
    return this.status(userId)
  }

  async removeItem(userId: string, id: string): Promise<PluggyStatusResponse> {
    const { count } = await this.prisma.pluggyItem.deleteMany({ where: { id, userId } })
    if (count === 0) throw new NotFoundException('Bank connection not found')
    return this.status(userId)
  }

  /**
   * Links a Pluggy account to a WIMM source (or unlinks it with `null`). A
   * card goes into a credit-card source and an account into anything else,
   * so card billing fields are always computed for card rows. A source takes
   * one Pluggy account.
   */
  async linkAccount(
    userId: string,
    id: string,
    sourceId: string | null,
  ): Promise<PluggyStatusResponse> {
    const account = await this.prisma.pluggyAccount.findFirst({ where: { id, userId } })
    if (!account) throw new NotFoundException('Bank account not found')
    if (sourceId !== null) {
      const source = await this.prisma.source.findFirst({
        where: { id: sourceId, userId },
        select: { type: true },
      })
      if (!source) throw new BadRequestException('Invalid source')
      const sourceIsCard = source.type === SourceType.CREDIT_CARD
      if ((account.type === 'CREDIT') !== sourceIsCard) {
        throw new BadRequestException(
          account.type === 'CREDIT'
            ? 'A credit card must be linked to a credit card source'
            : 'A bank account cannot be linked to a credit card source',
        )
      }
      const taken = await this.prisma.pluggyAccount.findFirst({
        where: { userId, sourceId, NOT: { id } },
        select: { id: true },
      })
      if (taken) {
        throw new BadRequestException('This source is already linked to another bank account')
      }
    }
    await this.prisma.pluggyAccount.update({ where: { id }, data: { sourceId } })
    return this.status(userId)
  }

  /** Reads the linked Pluggy account and returns an import preview for `sourceId`. */
  async preview(
    userId: string,
    sourceId: string,
    dateFrom?: string,
    now: Date = new Date(),
  ): Promise<ImportPreviewResponse> {
    const account = await this.prisma.pluggyAccount.findFirst({
      where: { userId, sourceId },
      include: { pluggyItem: true },
    })
    if (!account) {
      throw new BadRequestException('This source is not linked to a Meu Pluggy account')
    }

    const from =
      dateFrom ?? isoDay(new Date(now.getTime() - DEFAULT_SYNC_DAYS * 86_400_000))
    if (from > isoDay(now)) {
      throw new BadRequestException('The start date is in the future')
    }

    const client = await this.clientFor(userId)
    const item = await this.refreshItem(userId, client, account.pluggyItem.itemId)
    if (isAuthorizationExpired(item)) {
      // Reads come back empty after expiry, so a preview would look like
      // "nothing new" -- refuse instead, and say what to do.
      throw new ConflictException(
        'Your Meu Pluggy authorization for this bank expired. Renew it in Meu Pluggy, then sync again.',
      )
    }

    const warnings: ImportParserWarning[] = []
    if (item.errorCode || (item.status && item.status !== 'UPDATED')) {
      warnings.push({
        code: 'pluggy_item_not_updated',
        message:
          `Meu Pluggy reports this bank connection as ${item.status ?? 'unknown'}` +
          `${item.errorCode ? ` (${item.errorCode})` : ''}. The data below may be out of date.`,
        severity: 'warning',
      })
    }

    const [transactions, bills] = await this.call(() =>
      Promise.all([
        client.listTransactions(account.accountId, from),
        account.type === 'CREDIT' ? client.listBills(account.accountId) : Promise.resolve([]),
      ]),
    )
    const mapped = mapPluggyTransactions({
      accountType: account.type as PluggyAccountType,
      accountCurrencyCode: account.currencyCode,
      transactions,
      bills,
    })
    if (mapped.rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `More than ${MAX_IMPORT_ROWS} transactions; choose a later start date`,
      )
    }

    const built = await this.imports.buildPreviewRows(userId, sourceId, mapped.rows)
    const rows = built.rows.map((r, i) => {
      const billing = mapped.rows[i]!.statementBilling
      return billing ? { ...r, statementBilling: billing } : r
    })

    const label = [item.connectorName, account.name].filter(Boolean).join(' · ')
    return {
      format: ImportBatchFormat.PLUGGY,
      fileName: `Meu Pluggy · ${label} · ${from}..${isoDay(now)}`.slice(0, 512),
      rows,
      totalParsed: rows.length,
      duplicateCount: built.duplicateCount,
      newCount: built.newCount,
      parserWarnings: [...warnings, ...mapped.warnings],
    }
  }

  /**
   * The running bill of every card linked to a source, read live from
   * Pluggy and never stored. A card whose connection fails (an expired
   * authorization, Pluggy down) is reported in `errors` rather than failing
   * the others; rejected credentials fail the whole request.
   */
  async openBills(userId: string, now: Date = new Date()): Promise<OpenCardBillsResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pluggyCredentialsEncrypted: true },
    })
    const stored = user?.pluggyCredentialsEncrypted ?? null
    if (stored === null || !this.crypto.canDecrypt(stored)) {
      return { configured: false, bills: [], errors: [] }
    }

    const cards = await this.prisma.pluggyAccount.findMany({
      where: { userId, type: 'CREDIT', sourceId: { not: null } },
      include: { pluggyItem: true, source: true },
      orderBy: { createdAt: 'asc' },
    })
    const response: OpenCardBillsResponse = { configured: true, bills: [], errors: [] }
    if (cards.length === 0) return response

    const client = await this.clientFor(userId)
    // Rejected credentials concern every card: fail the request, not each card.
    await this.call(() => client.authenticate())
    const itemChecks = new Map<string, Promise<Awaited<ReturnType<PluggySyncService['refreshItem']>>>>()
    const from = isoDay(new Date(now.getTime() - OPEN_BILL_LOOKBACK_DAYS * 86_400_000))

    for (const card of cards) {
      const source = card.source!
      const fail = (message: string, authorizationExpired: boolean) =>
        response.errors.push({ sourceId: source.id, sourceName: source.name, message, authorizationExpired })
      try {
        let check = itemChecks.get(card.pluggyItemId)
        if (!check) {
          check = this.refreshItem(userId, client, card.pluggyItem.itemId)
          itemChecks.set(card.pluggyItemId, check)
        }
        const item = await check
        if (isAuthorizationExpired(item)) {
          fail(
            'Your Meu Pluggy authorization for this bank expired. Renew it in Meu Pluggy.',
            true,
          )
          continue
        }
        const [transactions, bills] = await this.call(() =>
          Promise.all([
            client.listTransactions(card.accountId, from),
            client.listBills(card.accountId),
          ]),
        )
        const bill = computeOpenCardBill({
          accountCurrencyCode: card.currencyCode,
          transactions,
          bills,
          closingDay: source.closingDay,
          dueDay: source.dueDay,
          now,
        })
        if (!bill) {
          fail('No closed bill from the bank and no closing/due day on this card.', false)
          continue
        }
        if (item.errorCode || (item.status && item.status !== 'UPDATED')) {
          bill.warnings.unshift({
            code: 'pluggy_item_not_updated',
            message:
              `Meu Pluggy reports this bank connection as ${item.status ?? 'unknown'}` +
              `${item.errorCode ? ` (${item.errorCode})` : ''}. The bill may be out of date.`,
            severity: 'warning',
          })
        }
        response.bills.push({
          sourceId: source.id,
          sourceName: source.name,
          connectorName: item.connectorName,
          ...bill,
        })
      } catch (e) {
        if (e instanceof HttpException) {
          fail(e.message, false)
          continue
        }
        throw e
      }
    }
    return response
  }

  private async refreshItem(
    userId: string,
    client: PluggyClient,
    itemId: string,
  ): Promise<{ status: string | null; errorCode: string | null; connectorName: string | null }> {
    const remote: PluggyItem = await this.call(() => client.getItem(itemId))
    const fields = {
      connectorName: remote.connector?.name ?? null,
      status: remote.status ?? null,
      errorCode: remote.error?.code ?? null,
      checkedAt: new Date(),
    }
    const item = await this.prisma.pluggyItem.upsert({
      where: { userId_itemId: { userId, itemId } },
      create: { userId, itemId, ...fields },
      update: fields,
    })

    if (!isAuthorizationExpired(item)) {
      const accounts = await this.call(() => client.listAccounts(itemId))
      for (const a of accounts) {
        if (a.type !== 'BANK' && a.type !== 'CREDIT') continue
        const data = {
          type: a.type,
          name: (a.marketingName || a.name || a.type).slice(0, 200),
          currencyCode: a.currencyCode || 'BRL',
        }
        await this.prisma.pluggyAccount.upsert({
          where: { userId_accountId: { userId, accountId: a.id } },
          create: { userId, pluggyItemId: item.id, accountId: a.id, ...data },
          update: { pluggyItemId: item.id, ...data },
        })
      }
    }
    return item
  }

  private async clientFor(userId: string): Promise<PluggyClient> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pluggyCredentialsEncrypted: true },
    })
    if (!user?.pluggyCredentialsEncrypted) {
      throw new BadRequestException('Meu Pluggy credentials are not configured')
    }
    let credentials: PluggyCredentials
    try {
      credentials = JSON.parse(this.crypto.decrypt(user.pluggyCredentialsEncrypted))
    } catch {
      throw new BadRequestException(
        'The stored Meu Pluggy credentials cannot be read; enter them again',
      )
    }
    return new PluggyClient(credentials, this.fetchImpl)
  }

  /** Maps Pluggy failures to HTTP errors the user can act on. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      if (e instanceof PluggyCredentialsError) {
        throw new BadRequestException('Meu Pluggy rejected the client id or secret')
      }
      if (e instanceof PluggyItemNotFoundError) {
        throw new BadRequestException('Meu Pluggy has no connection with this item id')
      }
      if (e instanceof PluggyApiError) {
        throw new BadGatewayException(e.message)
      }
      if (e instanceof TypeError) {
        // fetch() rejects with a TypeError when the network is unreachable.
        throw new BadGatewayException('Could not reach Meu Pluggy')
      }
      throw e
    }
  }
}
