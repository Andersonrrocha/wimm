import { BadRequestException, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import Database = require('better-sqlite3')
import {
  RecurrenceEndMode,
  RecurrenceFrequency,
  SourceType,
  TransactionKind,
} from '@wimm/shared'
import { LocalPrismaService } from '../prisma/local/local-prisma.service'
import { applySqliteMigrationChain } from '../prisma/local/sqlite-migration-chain'
import type { PrismaService } from '../prisma/prisma.service'
import { RecurrencesService } from '../recurrences/recurrences.service'
import { SourcesService } from '../sources/sources.service'
import { TransactionsService } from '../transactions/transactions.service'
import { TransfersService } from '../transfers/transfers.service'
import { ForecastService } from './forecast.service'

/** The stated balance and the forecast on a real SQLite database. */
const ROOT = '/tmp/wimm-forecast-integration-spec'
const USER = 'user-1'
const DAY = 86_400_000
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10)

describe('ForecastService (SQLite)', () => {
  let prisma: LocalPrismaService
  let sources: SourcesService
  let transactions: TransactionsService
  let recurrences: RecurrencesService
  let forecast: ForecastService
  let account: string
  let card: string

  beforeEach(async () => {
    mkdirSync(ROOT, { recursive: true })
    const file = join(ROOT, `${randomUUID()}.db`)
    const db = new Database(file)
    applySqliteMigrationChain(db)
    db.close()
    prisma = new LocalPrismaService(file)
    await prisma.onModuleInit()
    const asService = prisma as unknown as PrismaService
    sources = new SourcesService(asService)
    transactions = new TransactionsService(asService)
    recurrences = new RecurrencesService(asService)
    forecast = new ForecastService(asService)
    for (const id of [USER, 'user-2']) {
      await prisma.user.create({
        data: { id, email: `${id}@example.test`, username: id, passwordHash: 'x' },
      })
    }
    account = (await sources.createForUser(USER, { name: 'Account', type: SourceType.BANK_ACCOUNT })).id
    // The bill open today is due in the future whatever the day the test runs.
    card = (
      await sources.createForUser(USER, {
        name: 'Card',
        type: SourceType.CREDIT_CARD,
        closingDay: 31,
        dueDay: 10,
      })
    ).id
  })

  afterEach(async () => {
    await prisma.onModuleDestroy()
    rmSync(ROOT, { recursive: true, force: true })
  })

  it('states, restates and forgets a balance', async () => {
    const set = await sources.setBalanceForUser(USER, account, { balance: -12.34, asOf: day(-1) })
    expect(set).toMatchObject({ balance: '-12.34', balanceAsOf: day(-1) })
    expect(set).not.toHaveProperty('balanceCents')
    expect((await sources.setBalanceForUser(USER, account, { balance: 0 })).balance).toBe('0.00')
    expect(await sources.setBalanceForUser(USER, account, { balance: null })).toMatchObject({
      balance: null,
      balanceAsOf: null,
    })
  })

  it('refuses a balance on a card, in the future, on a bad date or for someone else', async () => {
    const set = (id: string, asOf?: string, user = USER) =>
      sources.setBalanceForUser(user, id, { balance: 1, asOf })
    await expect(set(card)).rejects.toThrow(BadRequestException)
    await expect(set(account, day(3))).rejects.toThrow(BadRequestException)
    await expect(set(account, '2026-02-30')).rejects.toThrow(BadRequestException)
    await expect(set(account, undefined, 'user-2')).rejects.toThrow(NotFoundException)
  })

  it('drops the balance when an account becomes a card', async () => {
    await sources.setBalanceForUser(USER, account, { balance: 10 })
    const updated = await sources.updateForUser(USER, account, {
      type: SourceType.CREDIT_CARD,
      closingDay: 1,
      dueDay: 10,
    })
    expect(updated.balance).toBeNull()
  })

  it('joins balance, card purchases, recurrences and payments', async () => {
    await sources.setBalanceForUser(USER, account, { balance: 1000, asOf: day(-2) })
    const add = (sourceId: string, amount: number, offset: number) =>
      transactions.createForUser(USER, {
        kind: TransactionKind.EXPENSE,
        amount,
        description: 'row',
        occurredAt: `${day(offset)}T12:00:00.000Z`,
        sourceId,
      })
    await add(account, 100, -1)
    await add(card, 250, 0)
    await recurrences.createForUser(USER, {
      kind: TransactionKind.EXPENSE,
      amount: 40,
      description: 'Weekly',
      frequency: RecurrenceFrequency.WEEKLY,
      startDate: day(0),
      endMode: RecurrenceEndMode.UNTIL_DATE,
      endDate: day(0),
      sourceId: account,
    })

    const before = await forecast.forUser(USER)
    expect(before).toMatchObject({ balance: '900.00', billsTotal: '250.00', free: '610.00' })

    // Generated into a transaction, the occurrence is spent once, not twice.
    await recurrences.materializeForUser(USER, { until: day(0) })
    const after = await forecast.forUser(USER)
    expect(after).toMatchObject({ balance: '860.00', commitmentsTotal: '0.00', free: '610.00' })

    expect((await forecast.forUser('user-2')).bills).toEqual([])
  })

  it('reads a linked bill payment', async () => {
    const now = new Date(Date.UTC(2026, 5, 5, 12))
    await prisma.source.update({
      where: { id: account },
      data: {
        balanceCents: 100_000,
        balanceAsOf: new Date(Date.UTC(2026, 5, 1)),
        balanceSetAt: new Date(Date.UTC(2026, 5, 1, 12)),
      },
    })
    await transactions.createForUser(USER, {
      kind: TransactionKind.EXPENSE,
      amount: 300,
      description: 'Shoes',
      occurredAt: '2026-05-20T12:00:00.000Z',
      sourceId: card,
    })
    expect(await forecast.forUser(USER, undefined, now)).toMatchObject({ free: '700.00' })

    const payment = await transactions.createForUser(USER, {
      kind: TransactionKind.EXPENSE,
      amount: 300,
      description: 'Card bill',
      occurredAt: '2026-06-04T12:00:00.000Z',
      sourceId: account,
    })
    await new TransfersService(prisma as unknown as PrismaService).createForUser(USER, {
      fromTransactionId: payment.id,
      toSourceId: card,
    })
    const paid = await forecast.forUser(USER, undefined, now)
    expect(paid).toMatchObject({ balance: '700.00', free: '700.00' })
    expect(paid.bills[0]).toMatchObject({ status: 'CLOSED', remaining: '0.00' })
  })

  it('tries a purchase out without recording it', async () => {
    const now = new Date(Date.UTC(2026, 5, 10, 12))
    await prisma.source.update({
      where: { id: account },
      data: {
        balanceCents: 100_000,
        balanceAsOf: new Date(Date.UTC(2026, 5, 9)),
        balanceSetAt: new Date(Date.UTC(2026, 5, 9, 12)),
      },
    })
    const spend = (description: string, amount: number, occurredAt: string) =>
      transactions.createForUser(USER, {
        kind: TransactionKind.EXPENSE,
        amount,
        description,
        occurredAt: `${occurredAt}T12:00:00.000Z`,
        sourceId: account,
      })
    await spend('Market', 100, '2026-04-10')
    await spend('Market', 200, '2026-05-10')
    await spend(' gym ', 500, '2026-05-12')
    // Too old, and the current month, which is not over.
    await spend('Market', 900, '2026-02-10')
    await spend('Market', 50, '2026-06-02')
    await recurrences.createForUser(USER, {
      kind: TransactionKind.EXPENSE,
      amount: 10,
      description: 'Gym',
      frequency: RecurrenceFrequency.MONTHLY,
      startDate: '2026-06-12',
      endMode: RecurrenceEndMode.INDEFINITE,
      sourceId: account,
    })
    const rows = await prisma.transaction.count()

    const r = await forecast.simulateForUser(
      USER,
      { amount: 100, installments: 3, sourceId: card },
      now,
    )
    // The gym is a recurrence already, so it is not everyday spending.
    expect(r.everydayPerMonth).toBe('150.00')
    expect(r.payments).toEqual([
      { date: '2026-07-10', amount: '33.34' },
      { date: '2026-08-10', amount: '33.33' },
      { date: '2026-09-10', amount: '33.33' },
    ])
    expect(r).toMatchObject({ verdict: 'YES', forecast: { billsTotal: '33.34' } })
    expect(await prisma.transaction.count()).toBe(rows)

    const tryIt = (over: object) =>
      forecast.simulateForUser(USER, { amount: 10, sourceId: account, ...over }, now)
    await expect(tryIt({ installments: 2 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(tryIt({ sourceId: randomUUID() })).rejects.toBeInstanceOf(NotFoundException)
    await expect(
      forecast.simulateForUser('user-2', { amount: 10, sourceId: account }, now),
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("uses the client's day only when it is a plausible today", async () => {
    const now = new Date(Date.UTC(2026, 5, 5, 1))
    expect((await forecast.forUser(USER, '2026-06-04', now)).today).toBe('2026-06-04')
    expect((await forecast.forUser(USER, '2031-01-01', now)).today).toBe('2026-06-05')
  })
})
