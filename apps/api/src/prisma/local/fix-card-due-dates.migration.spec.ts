import { randomUUID } from 'crypto'
import { mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import Database = require('better-sqlite3')
import { SourceType, TransactionKind } from '@wimm/shared'
import { LocalPrismaService } from './local-prisma.service'
import { applySqliteMigrationChain, discoverMigrations } from './sqlite-migration-chain'

/**
 * 0002_fix_card_due_dates rewrites due dates that the old billing-cycle rule
 * put one month late. Rows are written through Prisma so they are stored in
 * the adapter's real date format, then the migration's SQL is run on them.
 */
const ROOT = '/tmp/wimm-fix-card-due-dates-spec'
const USER = 'user-1'
const MIGRATION = discoverMigrations().find((m) => m.name === '0002_fix_card_due_dates')!

const midnight = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

describe('0002_fix_card_due_dates (SQLite)', () => {
  let file: string

  beforeAll(() => mkdirSync(ROOT, { recursive: true }))
  afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

  beforeEach(() => {
    file = join(ROOT, `${randomUUID()}.db`)
    const db = new Database(file)
    applySqliteMigrationChain(db)
    db.close()
  })

  async function withPrisma<T>(fn: (prisma: LocalPrismaService) => Promise<T>): Promise<T> {
    const prisma = new LocalPrismaService(file)
    await prisma.onModuleInit()
    try {
      return await fn(prisma)
    } finally {
      await prisma.onModuleDestroy()
    }
  }

  function runMigration() {
    const db = new Database(file)
    db.exec(MIGRATION.sql)
    db.close()
  }

  it('moves rule-computed due dates back into the closing month only where due follows closing', async () => {
    await withPrisma(async (prisma) => {
      await prisma.user.create({
        data: { id: USER, email: 'u@example.test', username: 'u', passwordHash: 'x' },
      })
      await prisma.source.createMany({
        data: [
          { id: 'early', userId: USER, name: 'Closes 5, due 15', type: SourceType.CREDIT_CARD, closingDay: 5, dueDay: 15 },
          { id: 'late', userId: USER, name: 'Closes 25, due 5', type: SourceType.CREDIT_CARD, closingDay: 25, dueDay: 5 },
          { id: 'clamp', userId: USER, name: 'Closes 5, due 31', type: SourceType.CREDIT_CARD, closingDay: 5, dueDay: 31 },
          { id: 'bank', userId: USER, name: 'Checking', type: SourceType.BANK_ACCOUNT },
        ],
      })
      const row = (id: string, sourceId: string, cycle: [number, number] | null, due: Date | null) => ({
        id,
        userId: USER,
        sourceId,
        kind: TransactionKind.EXPENSE,
        amountCents: 1_000,
        description: id,
        occurredAt: noon('2026-10-20'),
        billingCycleYear: cycle?.[0] ?? null,
        billingCycleMonth: cycle?.[1] ?? null,
        expectedDueDate: due,
      })
      await prisma.transaction.createMany({
        data: [
          row('old-rule', 'early', [2026, 11], midnight('2026-12-15')),
          row('statement', 'early', [2026, 11], noon('2026-12-15')),
          row('already-fixed', 'early', [2026, 11], midnight('2026-11-15')),
          row('year-end', 'early', [2026, 12], midnight('2027-01-15')),
          row('closes-late', 'late', [2026, 11], midnight('2026-12-05')),
          row('clamped', 'clamp', [2026, 2], midnight('2026-03-31')),
          row('bank', 'bank', null, null),
        ],
      })
    })

    runMigration()
    runMigration() // re-running must change nothing

    const dues = await withPrisma(async (prisma) => {
      const rows = await prisma.transaction.findMany({ select: { id: true, expectedDueDate: true } })
      return Object.fromEntries(rows.map((r) => [r.id, r.expectedDueDate?.toISOString() ?? null]))
    })

    expect(dues).toEqual({
      'old-rule': '2026-11-15T00:00:00.000Z',
      statement: '2026-12-15T12:00:00.000Z',
      'already-fixed': '2026-11-15T00:00:00.000Z',
      'year-end': '2026-12-15T00:00:00.000Z',
      'closes-late': '2026-12-05T00:00:00.000Z',
      clamped: '2026-02-28T00:00:00.000Z',
      bank: null,
    })
  })
})
