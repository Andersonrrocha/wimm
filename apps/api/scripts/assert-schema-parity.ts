/**
 * Guard against drift between the two Prisma schemas and the SQLite
 * migration chain.
 *
 * WIMM maintains a PostgreSQL schema (hosted build) and a SQLite schema
 * (desktop build), derived from it. The desktop schema ships as a migration
 * chain -- a frozen `0000_baseline` plus one incremental migration per schema
 * change -- applied at boot by `src/prisma/local/migration-runner.ts`. Four
 * independent things rot the same way, someone changes one side only:
 *
 *   1. schema.sqlite.prisma stops matching what deriving it from
 *      schema.prisma would produce.
 *   2. The chain's resulting schema stops carrying exactly the CHECK
 *      constraints CHECK_CONSTRAINTS declares (Prisma does not model CHECK,
 *      so these are injected at generation time and can silently fall out).
 *   3. The chain stops amounting to schema.sqlite.prisma -- a schema change
 *      was made without generating its migration.
 *   4. A committed migration's bytes stop matching the checksum recorded
 *      when it was created. The runner hard-fails at boot on a changed
 *      migration a database already applied, so editing one after it ships
 *      breaks every user's database after an auto-update. This is the check
 *      that makes the baseline -- and everything after it -- frozen.
 *
 * Checks 2 and 3 execute the chain in an in-memory SQLite database and
 * compare schema *shapes* (src/prisma/sqlite-schema-shape.ts), not text: an
 * `ADD COLUMN` migration and a from-scratch `CREATE TABLE` store different
 * text for the same table.
 *
 * Each check is reported independently -- this guard does not stop at the
 * first failure, because a run that fixes check 1 but leaves the others
 * unreported would send someone back through CI one failure at a time.
 *
 * This guard opens no database file: check 3 shells out to `prisma migrate
 * diff --from-empty`, which reads the schema file and emits DDL text, and
 * both databases it compares live in memory.
 *
 * Run: pnpm --filter @wimm/api run assert:parity
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { CHECK_CONSTRAINTS } from '../src/prisma/check-constraints'
import { applySqliteMigrationChain, discoverMigrations } from '../src/prisma/local/sqlite-migration-chain'
import { describeSqliteSchema, diffSchemaShapes, type SchemaShape } from '../src/prisma/sqlite-schema-shape'
import { readChecksumLock, regenerateTargetDdl } from './generate-sqlite-migration'
import { deriveSqliteSchema } from './generate-sqlite-schema'
import { renderCheck } from './inject-check-constraints'

// `@types/better-sqlite3` uses `export =`; `require` keeps this an ordinary
// CommonJS import (see `src/prisma/local/open-local-database.ts`).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3')

const API_DIR = join(__dirname, '..')
const PRISMA_DIR = join(API_DIR, 'prisma')
const SCHEMA = join(PRISMA_DIR, 'schema.prisma')
const SQLITE_SCHEMA = join(PRISMA_DIR, 'schema.sqlite.prisma')

const FIX_SCHEMA = 'pnpm --filter @wimm/api run gen:sqlite-schema'
const FIX_MIGRATION = 'pnpm --filter @wimm/api run gen:sqlite-migration <snake_case_name>'

type CheckResult = {
  name: string
  ok: boolean
  /** Present only when `ok` is false; always ends with the exact fix command. */
  message?: string
}

/** Check 1: schema.sqlite.prisma matches deriving it from schema.prisma, byte for byte. */
function checkDerivedSchemaCurrent(): CheckResult {
  const name = 'Derived schema is current (schema.sqlite.prisma)'
  const committed = readFileSync(SQLITE_SCHEMA, 'utf8')
  const derived = deriveSqliteSchema(readFileSync(SCHEMA, 'utf8'))

  if (derived === committed) return { name, ok: true }

  return {
    name,
    ok: false,
    message:
      'prisma/schema.sqlite.prisma does not match what deriving it from schema.prisma ' +
      `would produce.\n  Fix: ${FIX_SCHEMA}`,
  }
}

/** Executes SQL in a fresh in-memory database and returns its schema shape. */
function shapeOf(sqlParts: string[]): SchemaShape {
  const db = new Database(':memory:')
  try {
    for (const sql of sqlParts) db.exec(sql)
    return describeSqliteSchema(db)
  } finally {
    db.close()
  }
}

/** The shape the committed chain produces, or the error that stopped it executing. */
function chainShape(): SchemaShape | Error {
  const db = new Database(':memory:')
  try {
    applySqliteMigrationChain(db)
    return describeSqliteSchema(db)
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err))
  } finally {
    db.close()
  }
}

/**
 * Check 2: every table the chain produces carries exactly the CHECK clauses
 * CHECK_CONSTRAINTS declares for it -- compared as a sorted list, so a
 * missing, extra or duplicated clause all fail. Several constraints render
 * byte-identical text (`"kind" IN ('INCOME', 'EXPENSE')` in three tables), so
 * scoping per table is what catches one leaking into the wrong table.
 */
function checkChainCarriesConstraints(shape: SchemaShape | Error): CheckResult {
  const name = 'Migration chain carries every CHECK constraint'
  if (shape instanceof Error) {
    return { name, ok: false, message: `The migration chain does not execute:\n${shape.message}` }
  }

  const problems: string[] = []
  const tables = new Set([...Object.keys(shape), ...CHECK_CONSTRAINTS.map((c) => c.table)])
  for (const table of [...tables].sort()) {
    const expected = CHECK_CONSTRAINTS.filter((c) => c.table === table)
      .map(renderCheck)
      .sort()
    if (shape[table] === undefined) {
      problems.push(`table "${table}": declared in CHECK_CONSTRAINTS but not created by the chain`)
      continue
    }
    const actual = shape[table].checks
    if (actual.length !== expected.length || actual.some((c, i) => c !== expected[i])) {
      problems.push(`table "${table}": expected [${expected.join('; ')}], found [${actual.join('; ')}]`)
    }
  }

  if (problems.length === 0) return { name, ok: true }
  return {
    name,
    ok: false,
    message:
      'The schema the migration chain produces does not carry exactly what CHECK_CONSTRAINTS declares:\n' +
      problems.map((p) => `    - ${p}`).join('\n') +
      `\n  Fix: ${FIX_MIGRATION}`,
  }
}

/** Check 3: the chain amounts to schema.sqlite.prisma built from scratch (with CHECK constraints). */
function checkChainMatchesSchema(shape: SchemaShape | Error): CheckResult {
  const name = 'Migration chain matches schema.sqlite.prisma'
  if (shape instanceof Error) {
    return { name, ok: false, message: `The migration chain does not execute:\n${shape.message}` }
  }

  let target: SchemaShape
  try {
    target = shapeOf([regenerateTargetDdl()])
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return { name, ok: false, message: `schema.sqlite.prisma could not be regenerated, so parity could not be verified:\n${detail}` }
  }

  const problems = diffSchemaShapes(target, shape, { expected: 'schema.sqlite.prisma', actual: 'the migration chain' })
  if (problems.length === 0) return { name, ok: true }
  return {
    name,
    ok: false,
    message:
      'The committed migration chain does not amount to schema.sqlite.prisma -- a schema change has no migration:\n' +
      problems.map((p) => `    - ${p}`).join('\n') +
      `\n  Fix: ${FIX_MIGRATION}`,
  }
}

/**
 * Check 4: every committed migration is recorded in migration-checksums.json,
 * and its bytes still hash to the recorded value. Never "fixed" by updating
 * the recorded checksum of a migration that has shipped -- restore the file
 * and put the change in a new migration instead.
 */
function checkMigrationsUnchanged(): CheckResult {
  const name = 'Committed migrations are unchanged (migration-checksums.json)'
  const lock = readChecksumLock()
  const migrations = discoverMigrations()
  const problems: string[] = []

  for (const m of migrations) {
    const recorded = lock[m.name]
    if (recorded === undefined) {
      problems.push(`${m.name}: not recorded -- run \`gen:sqlite-migration --lock-new\` once it is final`)
    } else if (recorded !== m.checksum) {
      problems.push(
        `${m.name}: its migration.sql changed after it was recorded. Restore it (git checkout) and put the ` +
          'change in a new migration -- a database that already applied it refuses to boot otherwise',
      )
    }
  }
  for (const recordedName of Object.keys(lock)) {
    if (!migrations.some((m) => m.name === recordedName)) {
      problems.push(`${recordedName}: recorded but its directory is gone -- a shipped migration must never be deleted`)
    }
  }

  if (problems.length === 0) return { name, ok: true }
  return {
    name,
    ok: false,
    message: problems.map((p) => `    - ${p}`).join('\n'),
  }
}

function main(): number {
  const shape = chainShape()
  const results = [
    checkDerivedSchemaCurrent(),
    checkChainCarriesConstraints(shape),
    checkChainMatchesSchema(shape),
    checkMigrationsUnchanged(),
  ]

  for (const r of results) {
    if (r.ok) {
      console.log(`PASS: ${r.name}`)
    } else {
      console.error(`FAIL: ${r.name}`)
      console.error(
        r.message
          ?.split('\n')
          .map((line) => `  ${line}`)
          .join('\n'),
      )
    }
  }

  const failed = results.filter((r) => !r.ok)
  if (failed.length > 0) {
    console.error(`\n${failed.length} of ${results.length} schema parity checks failed.`)
    return 1
  }

  console.log(`\nAll ${results.length} schema parity checks passed.`)
  return 0
}

if (require.main === module) {
  process.exit(main())
}
