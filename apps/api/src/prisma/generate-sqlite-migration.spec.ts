import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  lockNewMigrations,
  nextMigrationName,
  readChecksumLock,
  rebuildForChecks,
  tablesWithStaleChecks,
} from '../../scripts/generate-sqlite-migration'
import { renderCheck, tableBlocks } from '../../scripts/inject-check-constraints'
import { CHECK_CONSTRAINTS } from './check-constraints'
import { applyPendingMigrations } from './local/migration-runner'
import { SQLITE_MIGRATIONS_DIR, applySqliteMigrationChain } from './local/sqlite-migration-chain'
import { describeSqliteSchema } from './sqlite-schema-shape'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3')

const BASELINE_SQL = readFileSync(join(SQLITE_MIGRATIONS_DIR, '0000_baseline/migration.sql'), 'utf8')
const TRANSACTION_KIND = CHECK_CONSTRAINTS.find((c) => c.table === 'Transaction' && c.column === 'kind')!

let work: string
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'wimm-gen-sqlite-migration-spec-'))
})
afterEach(() => {
  rmSync(work, { recursive: true, force: true })
})

function writeMigration(dir: string, name: string, sql: string): void {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'migration.sql'), sql, 'utf8')
}

describe('nextMigrationName', () => {
  it('numbers after the highest existing prefix', () => {
    expect(nextMigrationName(['0000_baseline'], 'add_note')).toBe('0001_add_note')
    expect(nextMigrationName(['0000_baseline', '0001_a', '0002_b'], 'c')).toBe('0003_c')
  })
})

describe('tablesWithStaleChecks', () => {
  it('is empty for the committed chain', () => {
    const db = new Database(':memory:')
    applySqliteMigrationChain(db)
    expect(tablesWithStaleChecks(describeSqliteSchema(db))).toEqual([])
    db.close()
  })
})

describe('lockNewMigrations', () => {
  it('records new migrations and never overwrites a recorded checksum', () => {
    const dir = join(work, 'migrations')
    const lockFile = join(work, 'lock.json')
    writeMigration(dir, '0000_baseline', 'SELECT 1;')

    expect(lockNewMigrations(dir, lockFile)).toEqual(['0000_baseline'])
    const recorded = readChecksumLock(lockFile)['0000_baseline']

    writeFileSync(join(dir, '0000_baseline/migration.sql'), 'SELECT 2;', 'utf8')
    writeMigration(dir, '0001_next', 'SELECT 3;')

    expect(lockNewMigrations(dir, lockFile)).toEqual(['0001_next'])
    expect(readChecksumLock(lockFile)['0000_baseline']).toBe(recorded)
  })
})

describe('rebuildForChecks, through the boot-time runner', () => {
  it('changes a CHECK constraint on a populated database without losing rows, references or indexes', () => {
    // A constraint-only change is invisible to Prisma's diff (it does not
    // model CHECK), so this rebuild is the only thing that carries it. Built
    // here against a target that widens Transaction.kind, then applied the
    // way an installed app would after an update.
    const widened = { ...TRANSACTION_KIND, values: [...TRANSACTION_KIND.values, 'TRANSFER'] }
    // Scoped to the Transaction block: the same CHECK text also appears in
    // Recurrence and SystemCategorizationRule.
    const block = tableBlocks(BASELINE_SQL).get('Transaction')!
    const targetDdl = BASELINE_SQL.replace(block, block.replace(renderCheck(TRANSACTION_KIND), renderCheck(widened)))
    expect(targetDdl).not.toBe(BASELINE_SQL)

    const dir = join(work, 'migrations')
    writeMigration(dir, '0000_baseline', BASELINE_SQL)
    const file = join(work, 'profile.db')
    const options = { file, migrationsDir: dir, backupDir: join(work, 'backups'), databaseId: 'spec' }
    applyPendingMigrations({ ...options, now: new Date('2026-01-01T00:00:00Z') })

    const seed = new Database(file)
    seed.exec(`
      INSERT INTO "User" (id, email, username, passwordHash, updatedAt) VALUES ('u1', 'a@b', 'a', 'x', CURRENT_TIMESTAMP);
      INSERT INTO "Source" (id, userId, name, type, updatedAt) VALUES ('s1', 'u1', 'Card', 'CREDIT_CARD', CURRENT_TIMESTAMP);
      INSERT INTO "Transaction" (id, userId, sourceId, kind, amountCents, description, occurredAt, updatedAt)
        VALUES ('t1', 'u1', 's1', 'EXPENSE', 1234, 'x', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    `)
    seed.close()

    writeMigration(dir, '0001_widen_transaction_kind', rebuildForChecks('Transaction', targetDdl))
    const result = applyPendingMigrations({ ...options, now: new Date('2026-01-02T00:00:00Z') })
    expect(result.applied).toEqual(['0001_widen_transaction_kind'])

    const db = new Database(file)
    try {
      db.pragma('foreign_keys = ON')
      expect(db.prepare(`SELECT id, sourceId, amountCents FROM "Transaction"`).all()).toEqual([
        { id: 't1', sourceId: 's1', amountCents: 1234 },
      ])
      expect(describeSqliteSchema(db).Transaction.checks).toEqual([renderCheck(widened)])
      expect(describeSqliteSchema(db).Transaction.indexes).toHaveLength(5)

      db.exec(`INSERT INTO "Transaction" (id, userId, kind, amountCents, description, occurredAt, updatedAt)
               VALUES ('t2', 'u1', 'TRANSFER', 1, 'x', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`)
      expect(() =>
        db.exec(`INSERT INTO "Transaction" (id, userId, kind, amountCents, description, occurredAt, updatedAt)
                 VALUES ('t3', 'u1', 'BOGUS', 1, 'x', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`),
      ).toThrow(/CHECK constraint failed/)
      expect(() => db.exec(`DELETE FROM "User" WHERE id = 'u1'`)).not.toThrow()
      expect(db.prepare(`SELECT COUNT(*) AS n FROM "Transaction"`).get()).toEqual({ n: 0 })
    } finally {
      db.close()
    }
  })
})
