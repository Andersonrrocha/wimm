import { randomUUID } from 'crypto'
import { mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import Database = require('better-sqlite3')
import { ChartDateMode, SourceType, TransactionKind } from '@wimm/shared'
import { LocalPrismaService } from '../prisma/local/local-prisma.service'
import { applySqliteMigrationChain } from '../prisma/local/sqlite-migration-chain'
import type { PrismaService } from '../prisma/prisma.service'
import { ReportsService } from '../reports/reports.service'
import { TransactionsService } from '../transactions/transactions.service'
import { TransfersService } from './transfers.service'

/**
 * Real services on a real SQLite database built by the committed migration
 * chain: the transfer is checked where it matters -- in what the reports
 * count -- not against mocked Prisma calls.
 */
const ROOT = '/tmp/wimm-transfers-integration-spec'
const USER = 'user-1'

describe('TransfersService (SQLite, real reports)', () => {
  let prisma: LocalPrismaService
  let transfers: TransfersService
  let reports: ReportsService
  let transactions: TransactionsService

  beforeEach(async () => {
    mkdirSync(ROOT, { recursive: true })
    const file = join(ROOT, `${randomUUID()}.db`)
    const db = new Database(file)
    applySqliteMigrationChain(db)
    db.close()
    prisma = new LocalPrismaService(file)
    await prisma.onModuleInit()
    const asService = prisma as unknown as PrismaService
    transfers = new TransfersService(asService)
    reports = new ReportsService(asService)
    transactions = new TransactionsService(asService)

    await prisma.user.create({
      data: {
        id: USER,
        email: 'u@example.test',
        username: 'u',
        passwordHash: 'x',
        chartDateMode: ChartDateMode.BILLING_CYCLE,
      },
    })
    await prisma.source.createMany({
      data: [
        { id: 'checking', userId: USER, name: 'Checking', type: SourceType.BANK_ACCOUNT },
        { id: 'savings', userId: USER, name: 'Savings', type: SourceType.BANK_ACCOUNT },
        { id: 'card', userId: USER, name: 'Card', type: SourceType.CREDIT_CARD, closingDay: 5, dueDay: 15 },
      ],
    })
  })

  afterEach(async () => {
    await prisma.onModuleDestroy()
  })

  afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

  const due = new Date('2026-11-15T00:00:00.000Z')

  async function seedBill() {
    // Two purchases on the November bill and the checking debit that paid it,
    // R$ 12.00 more than what was imported (an itemised row the export missed).
    await prisma.transaction.createMany({
      data: [
        { id: 'p1', userId: USER, sourceId: 'card', kind: TransactionKind.EXPENSE, amountCents: 30_000, description: 'Groceries', occurredAt: new Date('2026-10-20T12:00:00Z'), expectedDueDate: due, billingCycleMonth: 11, billingCycleYear: 2026 },
        { id: 'p2', userId: USER, sourceId: 'card', kind: TransactionKind.EXPENSE, amountCents: 20_000, description: 'Fuel', occurredAt: new Date('2026-11-03T12:00:00Z'), expectedDueDate: due, billingCycleMonth: 11, billingCycleYear: 2026 },
        { id: 'pay', userId: USER, sourceId: 'checking', kind: TransactionKind.EXPENSE, amountCents: 51_200, description: 'PAGAMENTO FATURA CARTAO', occurredAt: new Date('2026-11-14T12:00:00Z') },
        { id: 'salary', userId: USER, sourceId: 'checking', kind: TransactionKind.INCOME, amountCents: 900_000, description: 'Salary', occurredAt: new Date('2026-11-05T12:00:00Z') },
      ],
    })
  }

  const november = { from: '2026-11-01', to: '2026-11-30' }

  it('suggests the bill payment, links it with an adjustment, and reports count the bill once', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-20T00:00:00Z'), doNotFake: ['setImmediate', 'nextTick'] })
    try {
      await seedBill()
      expect((await reports.summaryForUser(USER, november)).expense).toBe('1012.00')

      const { items } = await transfers.suggestionsForUser(USER)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        reason: 'CARD_BILL_DESCRIPTION',
        fromTransaction: { id: 'pay' },
        toSourceId: 'card',
        cardBill: { purchasesTotal: '500.00', difference: '12.00' },
      })

      const transfer = await transfers.createForUser(USER, {
        fromTransactionId: 'pay',
        toSourceId: 'card',
        cardBillAdjustment: { dueDate: due.toISOString(), description: 'Card bill adjustment' },
      })
      expect(transfer).toMatchObject({ fromSourceId: 'checking', toSourceId: 'card' })
      expect(transfer.legs.map((l) => l.id)).toEqual(['pay'])

      // Purchases (500) + adjustment (12) = what was paid; the payment itself is gone.
      expect((await reports.summaryForUser(USER, november)).expense).toBe('512.00')
      const adjustment = await prisma.transaction.findFirstOrThrow({
        where: { description: 'Card bill adjustment' },
      })
      expect(adjustment).toMatchObject({ sourceId: 'card', amountCents: 1_200, kind: 'EXPENSE' })
      expect(adjustment.expectedDueDate?.toISOString()).toBe(due.toISOString())

      expect((await transfers.suggestionsForUser(USER)).items).toEqual([])
    } finally {
      jest.useRealTimers()
    }
  })

  it('links two legs, keeps them out of income and expense, and unlinks without deleting', async () => {
    await prisma.transaction.createMany({
      data: [
        { id: 'out', userId: USER, sourceId: 'checking', kind: TransactionKind.EXPENSE, amountCents: 10_000, description: 'Pix enviado', occurredAt: new Date('2026-11-10T12:00:00Z') },
        { id: 'in', userId: USER, sourceId: 'savings', kind: TransactionKind.INCOME, amountCents: 10_000, description: 'Pix recebido', occurredAt: new Date('2026-11-10T12:00:00Z') },
      ],
    })
    const transfer = await transfers.createForUser(USER, { fromTransactionId: 'out', toTransactionId: 'in' })
    expect(transfer.legs.map((l) => l.kind)).toEqual(['EXPENSE', 'INCOME'])
    expect(await reports.summaryForUser(USER, november)).toEqual({ income: '0.00', expense: '0.00', net: '0.00' })
    expect((await reports.byCategoryForUser(USER, november)).items).toEqual([])

    await expect(transactions.updateForUser(USER, 'out', { amount: 99 })).rejects.toThrow(/part of a transfer/)
    await expect(transactions.updateForUser(USER, 'out', { description: 'Pix to savings' })).resolves.toMatchObject({ transferId: transfer.id })

    await transfers.deleteForUser(USER, transfer.id)
    expect(await prisma.transaction.count({ where: { id: { in: ['out', 'in'] }, transferId: null } })).toBe(2)
    expect(await reports.summaryForUser(USER, november)).toEqual({ income: '100.00', expense: '100.00', net: '0.00' })
  })

  it('refuses invalid links', async () => {
    await seedBill()
    await expect(transfers.createForUser(USER, { toSourceId: 'card' })).rejects.toThrow(/at least one transaction/)
    await expect(transfers.createForUser(USER, { fromTransactionId: 'salary', toSourceId: 'card' })).rejects.toThrow(/must be an expense/)
    await expect(transfers.createForUser(USER, { fromTransactionId: 'pay', toSourceId: 'checking' })).rejects.toThrow(/two different sources/)
    await expect(transfers.createForUser(USER, { fromTransactionId: 'pay' })).rejects.toThrow(/Name the source/)
    await expect(
      transfers.createForUser(USER, { fromTransactionId: 'pay', toSourceId: 'savings', cardBillAdjustment: { dueDate: due.toISOString(), description: 'x' } }),
    ).rejects.toThrow(/credit card/)

    await transfers.createForUser(USER, { fromTransactionId: 'pay', toSourceId: 'card' })
    await expect(transfers.createForUser(USER, { fromTransactionId: 'pay', toSourceId: 'savings' })).rejects.toThrow(/already part of a transfer/)
  })

  it('refuses an adjustment when the payment does not exceed the imported purchases', async () => {
    await seedBill()
    await prisma.transaction.update({ where: { id: 'pay' }, data: { amountCents: 40_000 } })
    await expect(
      transfers.createForUser(USER, { fromTransactionId: 'pay', toSourceId: 'card', cardBillAdjustment: { dueDate: due.toISOString(), description: 'x' } }),
    ).rejects.toThrow(/nothing to adjust/)
    // Nothing half-done: the failed request linked nothing.
    expect(await prisma.transfer.count()).toBe(0)
  })

  it('stops suggesting a dismissed transaction, and drops a transfer whose last leg is deleted', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-20T00:00:00Z'), doNotFake: ['setImmediate', 'nextTick'] })
    try {
      await seedBill()
      await transfers.dismissForUser(USER, ['pay'])
      expect((await transfers.suggestionsForUser(USER)).items).toEqual([])
    } finally {
      jest.useRealTimers()
    }

    const transfer = await transfers.createForUser(USER, { fromTransactionId: 'pay', toSourceId: 'card' })
    await transactions.deleteForUser(USER, 'pay')
    expect(await prisma.transfer.findUnique({ where: { id: transfer.id } })).toBeNull()
  })
})
