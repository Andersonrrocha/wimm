import { BadRequestException, ConflictException } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import { randomUUID } from 'crypto'
import { mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import Database = require('better-sqlite3')
import {
  AiCategorizationMode,
  ImportBatchFormat,
  SourceType,
  TransactionKind,
  type CommitImportRequest,
  type ImportPreviewResponse,
} from '@wimm/shared'
import { AiKeyCrypto } from '../../ai/ai-key-crypto'
import type { AiCategorizerSelector } from '../../ai/ai-categorizer-selector.service'
import { DefaultCategoriesService } from '../../categories/default-categories.service'
import { CategorizationRulesService } from '../../categorization-rules/categorization-rules.service'
import { LocalPrismaService } from '../../prisma/local/local-prisma.service'
import { applySqliteMigrationChain } from '../../prisma/local/sqlite-migration-chain'
import type { PrismaService } from '../../prisma/prisma.service'
import { TransfersService } from '../../transfers/transfers.service'
import { CsvSourceMappingService } from '../csv-source-mapping.service'
import type { CommitImportDto } from '../dto/commit-import.dto'
import { ImportsService } from '../imports.service'
import type { FetchLike, PluggyTransaction } from './pluggy-client'
import { PluggySyncService } from './pluggy-sync.service'

/**
 * The bank-sync import end to end on a real SQLite database built by the
 * committed migration chain, with Pluggy's HTTP faked: credentials, items,
 * account linking, preview, the regular commit, deduplication on the next
 * sync, and the card-bill payment reaching the transfer suggestions.
 */
const ROOT = '/tmp/wimm-pluggy-sync-integration-spec'
const USER = 'user-1'
const CREDS = { clientId: 'cid', clientSecret: 'top-secret-value' }

const DAY = 86_400_000
const dayIso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString()

type FakePluggy = {
  itemStatus: string
  itemError: string | null
  checking: PluggyTransaction[]
  card: PluggyTransaction[]
}

function fakePluggy(state: FakePluggy): FetchLike {
  return async (url, init) => {
    const path = url.replace('https://api.pluggy.ai', '')
    const reply = (status: number, body: unknown) => ({
      status,
      ok: status < 300,
      json: async () => body,
    })
    if (path === '/auth') {
      const b = JSON.parse(init?.body ?? '{}') as { clientSecret?: string }
      return b.clientSecret === CREDS.clientSecret ? reply(200, { apiKey: 'k' }) : reply(401, {})
    }
    if (init?.headers?.['X-API-KEY'] !== 'k') return reply(403, {})
    if (path === '/items/item-nubank') {
      return reply(200, {
        id: 'item-nubank',
        status: state.itemStatus,
        connector: { name: 'Nubank' },
        error: state.itemError ? { code: state.itemError } : null,
      })
    }
    if (path.startsWith('/items/')) return reply(404, {})
    if (path.startsWith('/accounts?itemId=item-nubank')) {
      return reply(200, {
        results: [
          { id: 'acc-checking', type: 'BANK', name: 'Conta', currencyCode: 'BRL' },
          { id: 'acc-card', type: 'CREDIT', name: 'Cartão', currencyCode: 'BRL' },
        ],
      })
    }
    if (path.startsWith('/v2/transactions?accountId=acc-checking')) {
      return reply(200, { results: state.checking, next: null })
    }
    if (path.startsWith('/v2/transactions?accountId=acc-card')) {
      return reply(200, { results: state.card, next: null })
    }
    if (path.startsWith('/bills?accountId=acc-card')) {
      return reply(200, {
        results: [
          { id: 'bill-1', dueDate: dayIso(-5), billClosingDate: dayIso(-12), totalAmount: 150 },
        ],
        totalPages: 1,
      })
    }
    return reply(404, {})
  }
}

function toCommit(sourceId: string, p: ImportPreviewResponse): CommitImportDto {
  const body: CommitImportRequest = {
    sourceId,
    fileName: p.fileName,
    format: p.format,
    rows: p.rows
      .filter((r) => !r.isDuplicate)
      .map((r) => ({
        occurredAt: r.occurredAt,
        kind: r.kind,
        amount: Number(r.amount),
        description: r.description,
        ...(r.installmentCurrent != null && r.installmentTotal != null
          ? { installmentCurrent: r.installmentCurrent, installmentTotal: r.installmentTotal }
          : {}),
        ...(r.statementBilling ? { statementBilling: r.statementBilling } : {}),
      })),
  }
  return body as unknown as CommitImportDto
}

describe('PluggySyncService (SQLite, faked Pluggy HTTP)', () => {
  let prisma: LocalPrismaService
  let imports: ImportsService
  let pluggy: PluggySyncService
  let transfers: TransfersService
  let state: FakePluggy

  beforeEach(async () => {
    mkdirSync(ROOT, { recursive: true })
    const file = join(ROOT, `${randomUUID()}.db`)
    const db = new Database(file)
    applySqliteMigrationChain(db)
    db.close()
    prisma = new LocalPrismaService(file)
    await prisma.onModuleInit()
    const asService = prisma as unknown as PrismaService
    const defaults = new DefaultCategoriesService(asService)
    imports = new ImportsService(
      asService,
      new CategorizationRulesService(asService, defaults),
      defaults,
      { selectFor: jest.fn() } as unknown as AiCategorizerSelector,
      new CsvSourceMappingService(asService),
    )
    const crypto = new AiKeyCrypto({
      get: () => 'an-encryption-secret-of-enough-length',
    } as unknown as ConfigService)
    state = {
      itemStatus: 'UPDATED',
      itemError: null,
      checking: [
        // Paid the card bill: a debit on the checking account...
        { id: 'c1', date: dayIso(-6), description: 'Pagamento de fatura', amount: -150, currencyCode: 'BRL', type: 'DEBIT', status: 'POSTED' },
        { id: 'c2', date: dayIso(-3), description: 'Salário', amount: 5000, currencyCode: 'BRL', type: 'CREDIT', status: 'POSTED' },
      ],
      card: [
        { id: 'k1', date: dayIso(-20), description: 'Mercado', amount: 100, currencyCode: 'BRL', type: 'DEBIT', status: 'POSTED', creditCardMetadata: { billId: 'bill-1' } },
        { id: 'k2', date: dayIso(-18), description: 'Loja 02/03', amount: 50, currencyCode: 'BRL', type: 'DEBIT', status: 'POSTED', creditCardMetadata: { billId: 'bill-1', installmentNumber: 2, totalInstallments: 3 } },
        // ...and the matching credit on the card side.
        { id: 'k3', date: dayIso(-6), description: 'Pagamento recebido', amount: -150, currencyCode: 'BRL', type: 'CREDIT', status: 'POSTED', category: 'Credit card payment' },
        { id: 'k4', date: dayIso(-1), description: 'Café', amount: 12, currencyCode: 'BRL', type: 'DEBIT', status: 'PENDING' },
      ],
    }
    pluggy = new PluggySyncService(asService, crypto, imports, fakePluggy(state))
    transfers = new TransfersService(asService)

    await prisma.user.create({
      data: {
        id: USER,
        email: 'u@example.test',
        username: 'u',
        passwordHash: 'x',
        aiCategorizationMode: AiCategorizationMode.OFF,
      },
    })
    await prisma.source.createMany({
      data: [
        { id: 'checking', userId: USER, name: 'Checking', type: SourceType.BANK_ACCOUNT },
        { id: 'card', userId: USER, name: 'Card', type: SourceType.CREDIT_CARD, closingDay: 5, dueDay: 15 },
      ],
    })
  })

  afterEach(async () => {
    await prisma.onModuleDestroy()
  })

  afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

  async function connect() {
    await pluggy.saveCredentials(USER, CREDS)
    const status = await pluggy.addItem(USER, 'item-nubank')
    const accounts = status.items[0]!.accounts
    const checking = accounts.find((a) => a.type === 'BANK')!
    const card = accounts.find((a) => a.type === 'CREDIT')!
    await pluggy.linkAccount(USER, checking.id, 'checking')
    await pluggy.linkAccount(USER, card.id, 'card')
    return { checking, card }
  }

  it('stores the credentials encrypted, and refuses ones Pluggy rejects', async () => {
    await expect(
      pluggy.saveCredentials(USER, { clientId: 'cid', clientSecret: 'wrong' }),
    ).rejects.toBeInstanceOf(BadRequestException)
    expect((await pluggy.status(USER)).configured).toBe(false)

    const status = await pluggy.saveCredentials(USER, CREDS)
    expect(status.configured).toBe(true)
    const row = await prisma.user.findUnique({ where: { id: USER } })
    expect(row!.pluggyCredentialsEncrypted).toBeTruthy()
    expect(row!.pluggyCredentialsEncrypted).not.toContain(CREDS.clientSecret)
    expect(JSON.stringify(status)).not.toContain(CREDS.clientSecret)
  })

  it('adds an item with its accounts, and links each to a source of the right type', async () => {
    await pluggy.saveCredentials(USER, CREDS)
    await expect(pluggy.addItem(USER, 'item-unknown')).rejects.toBeInstanceOf(BadRequestException)

    const status = await pluggy.addItem(USER, 'item-nubank')
    expect(status.items).toHaveLength(1)
    expect(status.items[0]).toMatchObject({ connectorName: 'Nubank', status: 'UPDATED', authorizationExpired: false })
    const card = status.items[0]!.accounts.find((a) => a.type === 'CREDIT')!
    await expect(pluggy.linkAccount(USER, card.id, 'checking')).rejects.toThrow(
      'A credit card must be linked to a credit card source',
    )
    const linked = await pluggy.linkAccount(USER, card.id, 'card')
    expect(linked.items[0]!.accounts.find((a) => a.id === card.id)!.sourceId).toBe('card')
  })

  it('previews posted card rows on their bill, commits them as a PLUGGY batch, and dedupes the next sync', async () => {
    await connect()
    const preview = await pluggy.preview(USER, 'card')

    expect(preview.format).toBe(ImportBatchFormat.PLUGGY)
    expect(preview.rows.map((r) => r.description)).toEqual(['Mercado', 'Loja 02/03', 'Pagamento recebido'])
    expect(preview.parserWarnings?.map((w) => w.code)).toEqual(['pluggy_pending_skipped'])
    const billing = preview.rows[0]!.statementBilling!
    expect(billing.paymentDueDate).toBe(dayIso(-5).slice(0, 10))
    expect(billing.statementClosingDate).toBe(dayIso(-12).slice(0, 10))

    const result = await imports.commit(USER, toCommit('card', preview))
    expect(result.skippedDuplicates).toBe(0)
    const batch = await prisma.importBatch.findUnique({ where: { id: result.importBatchId } })
    expect(batch!.format).toBe('PLUGGY')

    const mercado = await prisma.transaction.findFirst({ where: { userId: USER, description: 'Mercado' } })
    const due = new Date(dayIso(-5))
    expect(mercado!.expectedDueDate!.toISOString()).toBe(
      new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate(), 12)).toISOString(),
    )
    const closing = new Date(dayIso(-12))
    expect(mercado!.billingCycleMonth).toBe(closing.getUTCMonth() + 1)
    expect(mercado!.billingCycleYear).toBe(closing.getUTCFullYear())

    // The installment keeps its numbers and projects the remaining one.
    const installment = await prisma.transaction.findMany({
      where: { userId: USER, installmentTotal: 3 },
      orderBy: { installmentCurrent: 'asc' },
    })
    expect(installment.map((t) => [t.installmentCurrent, t.isProjected])).toEqual([
      [2, false],
      [3, true],
    ])

    const again = await pluggy.preview(USER, 'card')
    expect(again.rows.every((r) => r.isDuplicate)).toBe(true)
    expect(again.newCount).toBe(0)
  })

  it('lets the existing transfer suggestions pair the bill payment with the card-side credit', async () => {
    await connect()
    await imports.commit(USER, toCommit('card', await pluggy.preview(USER, 'card')))
    await imports.commit(USER, toCommit('checking', await pluggy.preview(USER, 'checking')))

    const { items } = await transfers.suggestionsForUser(USER)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      reason: 'MATCHING_LEGS',
      fromSourceId: 'checking',
      toSourceId: 'card',
    })
    expect(items[0]!.fromTransaction!.description).toBe('Pagamento de fatura')
    expect(items[0]!.toTransaction!.description).toBe('Pagamento recebido')
    expect(items[0]!.toTransaction!.kind).toBe(TransactionKind.INCOME)
  })

  it('refuses to sync an expired authorization and keeps it visible', async () => {
    await connect()
    state.itemStatus = 'LOGIN_ERROR'
    state.itemError = 'USER_AUTHORIZATION_EXPIRED'

    await expect(pluggy.preview(USER, 'card')).rejects.toBeInstanceOf(ConflictException)
    const status = await pluggy.status(USER)
    expect(status.items[0]).toMatchObject({
      authorizationExpired: true,
      errorCode: 'USER_AUTHORIZATION_EXPIRED',
    })
  })

  it('warns when the item is not up to date, without failing the sync', async () => {
    await connect()
    state.itemStatus = 'OUTDATED'
    const preview = await pluggy.preview(USER, 'checking')
    expect(preview.parserWarnings?.[0]).toMatchObject({ code: 'pluggy_item_not_updated' })
    expect(preview.rows).toHaveLength(2)
  })

  it('computes the open card bill live, without storing anything', async () => {
    expect(await pluggy.openBills(USER)).toEqual({ configured: false, bills: [], errors: [] })
    await connect()
    const before = await prisma.transaction.count()

    const { configured, bills, errors } = await pluggy.openBills(USER)
    expect(configured).toBe(true)
    expect(errors).toEqual([])
    expect(bills).toHaveLength(1)
    expect(bills[0]).toMatchObject({
      sourceId: 'card',
      sourceName: 'Card',
      connectorName: 'Nubank',
      datesFrom: 'LAST_BILL',
      total: '12.00',
      items: [expect.objectContaining({ description: 'Café', amount: '12.00' })],
    })
    expect(await prisma.transaction.count()).toBe(before)
  })

  it('reports an expired authorization per card instead of failing the request', async () => {
    await connect()
    state.itemStatus = 'LOGIN_ERROR'
    state.itemError = 'USER_AUTHORIZATION_EXPIRED'
    const { bills, errors } = await pluggy.openBills(USER)
    expect(bills).toEqual([])
    expect(errors).toEqual([
      expect.objectContaining({ sourceId: 'card', authorizationExpired: true }),
    ])
  })

  it('needs a linked source', async () => {
    await pluggy.saveCredentials(USER, CREDS)
    await expect(pluggy.preview(USER, 'card')).rejects.toThrow('not linked')
  })
})
