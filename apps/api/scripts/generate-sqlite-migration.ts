/**
 * Author the next incremental SQLite migration.
 *
 * Why this exists: `0000_baseline` is frozen. Regenerating it on every schema
 * change rewrote a file every existing profile database had already applied,
 * and the boot-time runner (`src/prisma/local/migration-runner.ts`) hard-fails
 * on a checksum mismatch for an applied migration -- so the first schema
 * change after a release would have broken every user's database at boot,
 * after an auto-update. Every change now lands as its own `NNNN_<name>`
 * migration on top of the chain, and nothing already committed is touched.
 *
 * What it does:
 *
 * 1. Builds a scratch SQLite file by executing the committed chain.
 * 2. Asks Prisma for the DDL that takes that database to
 *    `schema.sqlite.prisma` (`prisma migrate diff --from-config-datasource`).
 * 3. Post-processes it exactly like every SQLite DDL in this repo: strips
 *    `PRAGMA foreign_keys` (the runner rejects it -- see
 *    `stripForeignKeysPragma`) and injects CHECK constraints into every
 *    `CREATE TABLE`, including `new_X` rebuilds.
 * 4. Prisma does not model CHECK, so a change that only touches a constraint
 *    (an enum gaining or losing a value) is invisible to its diff. For every
 *    table whose CHECK clauses in the chain differ from `CHECK_CONSTRAINTS`,
 *    and that Prisma's DDL does not already recreate, it appends a table
 *    rebuild -- SQLite has no `ALTER TABLE ... ADD CONSTRAINT`.
 * 5. Verifies before writing anything: the chain plus the new migration must
 *    produce the same schema shape as building `schema.sqlite.prisma` from
 *    scratch. If it does not, nothing is written.
 * 6. Writes `prisma/migrations-sqlite/NNNN_<name>/migration.sql` and records
 *    its checksum in `migration-checksums.json`.
 *
 * It never edits an existing migration. A migration that needs data changes
 * (a backfill, or rows a tightened CHECK would reject) is edited by hand
 * *before it is committed*, then its checksum is re-recorded with
 * `--lock-new` -- see prisma/migrations-sqlite/README.md.
 *
 * Run: pnpm --filter @wimm/api run gen:sqlite-migration <snake_case_name>
 *      pnpm --filter @wimm/api run gen:sqlite-migration --lock-new
 */
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CHECK_CONSTRAINTS } from '../src/prisma/check-constraints'
import {
  SQLITE_MIGRATIONS_DIR,
  applySqliteMigrationChain,
  discoverMigrations,
  migrationChecksum,
} from '../src/prisma/local/sqlite-migration-chain'
import { describeSqliteSchema, diffSchemaShapes, type SchemaShape } from '../src/prisma/sqlite-schema-shape'
import {
  findConstraintProblems,
  injectCheckConstraints,
  renderCheck,
  stripForeignKeysPragma,
  tableBlocks,
} from './inject-check-constraints'

// `@types/better-sqlite3` uses `export =`; `require` keeps this an ordinary
// CommonJS import (see `src/prisma/local/open-local-database.ts`).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3')

const API_DIR = join(__dirname, '..')
const SQLITE_SCHEMA = join(API_DIR, 'prisma/schema.sqlite.prisma')
export const CHECKSUMS_FILE = join(SQLITE_MIGRATIONS_DIR, 'migration-checksums.json')

const NAME_PATTERN = /^[a-z0-9]+(_[a-z0-9]+)*$/

// ---------------------------------------------------------------------------
// Checksum lock
// ---------------------------------------------------------------------------

export type ChecksumLock = Record<string, string>

export function readChecksumLock(file: string = CHECKSUMS_FILE): ChecksumLock {
  if (!existsSync(file)) return {}
  return JSON.parse(readFileSync(file, 'utf8')) as ChecksumLock
}

function writeChecksumLock(lock: ChecksumLock, file: string = CHECKSUMS_FILE): void {
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8')
}

/**
 * Records the checksum of every migration not in the lock yet. Never
 * overwrites an existing entry: a locked migration whose file changed is
 * exactly what the parity check exists to refuse.
 */
export function lockNewMigrations(migrationsDir: string = SQLITE_MIGRATIONS_DIR, file: string = CHECKSUMS_FILE): string[] {
  const lock = readChecksumLock(file)
  const added: string[] = []
  for (const m of discoverMigrations(migrationsDir)) {
    if (lock[m.name] === undefined) {
      lock[m.name] = m.checksum
      added.push(m.name)
    }
  }
  if (added.length > 0) writeChecksumLock(lock, file)
  return added
}

// ---------------------------------------------------------------------------
// Prisma
// ---------------------------------------------------------------------------

function runPrismaDiff(args: string[]): string {
  // stdout carries the DDL; Prisma's progress text goes to stderr. Only
  // stdout is used -- see assert-schema-parity.ts for the same reasoning.
  const result = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'diff', ...args, '--script'], {
    cwd: API_DIR,
    encoding: 'utf8',
  })
  if (result.error || result.status !== 0) {
    const detail = result.error ? result.error.message : (result.stderr || '').trim()
    throw new Error(`\`prisma migrate diff ${args.join(' ')}\` failed:\n${detail}`)
  }
  return result.stdout
}

/** `schema.sqlite.prisma` as from-scratch DDL with CHECK constraints -- what the chain must amount to. */
export function regenerateTargetDdl(): string {
  return injectCheckConstraints(stripForeignKeysPragma(runPrismaDiff(['--from-empty', '--to-schema', SQLITE_SCHEMA])))
}

/** Prisma's DDL from a database file to `schema.sqlite.prisma`. */
function diffFromDatabase(dbFile: string, workDir: string): string {
  // A dependency-free config: an object literal needs no `prisma/config`
  // import, so it can live in a temp directory outside the package.
  const config = join(workDir, 'prisma.config.ts')
  writeFileSync(
    config,
    `export default ${JSON.stringify({ schema: SQLITE_SCHEMA, datasource: { url: `file:${dbFile}` } })}\n`,
    'utf8',
  )
  return runPrismaDiff(['--config', config, '--from-config-datasource', '--to-schema', SQLITE_SCHEMA])
}

/** Prisma emits this comment, and nothing else, when there is nothing to do. */
function isEmptyDdl(ddl: string): boolean {
  return ddl
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('--')).length === 0
}

// ---------------------------------------------------------------------------
// Constraint-only rebuilds
// ---------------------------------------------------------------------------

function expectedChecks(table: string): string[] {
  return CHECK_CONSTRAINTS.filter((c) => c.table === table)
    .map(renderCheck)
    .sort()
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** Tables whose CHECK clauses in `shape` differ from what CHECK_CONSTRAINTS declares. */
export function tablesWithStaleChecks(shape: SchemaShape): string[] {
  return Object.keys(shape)
    .filter((table) => !sameList(shape[table].checks, expectedChecks(table)))
    .sort()
}

/** Tables a DDL script creates or rebuilds (`CREATE TABLE "X"` or `"new_X"`). */
function tablesCreatedBy(ddl: string): Set<string> {
  const created = new Set<string>()
  for (const name of tableBlocks(ddl).keys()) {
    created.add(name.startsWith('new_') ? name.slice('new_'.length) : name)
  }
  return created
}

/**
 * The statements that rebuild `table` so it carries the CHECK clauses the
 * target schema declares, preserving every row: the same create / copy /
 * drop / rename shape Prisma emits for its own rebuilds, followed by the
 * table's indexes (dropping a table drops its indexes).
 *
 * Rows a tightened constraint rejects make the `INSERT` fail, which rolls
 * back the runner's whole batch -- the user's database is left as it was.
 * Such a migration needs a hand-written data step before the copy.
 */
export function rebuildForChecks(table: string, targetDdl: string): string {
  const block = tableBlocks(targetDdl).get(table)
  if (block === undefined) {
    throw new Error(`Table "${table}" has stale CHECK constraints but is not in schema.sqlite.prisma`)
  }

  const columns = [...block.matchAll(/^ {4}"(\w+)"/gm)].map((m) => `"${m[1]}"`).join(', ')
  const indexes = targetDdl
    .split('\n')
    .filter((line) => new RegExp(`^CREATE (UNIQUE )?INDEX "[^"]+" ON "${table}"\\(`).test(line))

  return [
    `-- Rebuild "${table}" so its CHECK constraints match CHECK_CONSTRAINTS`,
    '-- (SQLite cannot alter a CHECK constraint in place).',
    block.replace(`CREATE TABLE "${table}" (`, `CREATE TABLE "new_${table}" (`),
    `INSERT INTO "new_${table}" (${columns}) SELECT ${columns} FROM "${table}";`,
    `DROP TABLE "${table}";`,
    `ALTER TABLE "new_${table}" RENAME TO "${table}";`,
    ...indexes,
    '',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

function shapeOf(sqlParts: string[]): SchemaShape {
  const db = new Database(':memory:')
  try {
    for (const sql of sqlParts) db.exec(sql)
    return describeSqliteSchema(db)
  } finally {
    db.close()
  }
}

export function nextMigrationName(existing: string[], name: string): string {
  const highest = existing.reduce((max, dir) => {
    const prefix = Number.parseInt(dir.slice(0, 4), 10)
    return Number.isNaN(prefix) ? max : Math.max(max, prefix)
  }, -1)
  return `${String(highest + 1).padStart(4, '0')}_${name}`
}

/**
 * Produces the next migration's SQL, or `null` when the chain already matches
 * `schema.sqlite.prisma`. Throws, writing nothing, if the result would not
 * bring the chain to the target schema.
 */
export function buildNextMigration(migrationsDir: string = SQLITE_MIGRATIONS_DIR): string | null {
  const targetDdl = regenerateTargetDdl()
  const targetProblems = findConstraintProblems(targetDdl)
  if (targetProblems.length > 0) {
    throw new Error(
      'CHECK_CONSTRAINTS does not fit schema.sqlite.prisma:\n' + targetProblems.map((p) => `  - ${p}`).join('\n'),
    )
  }

  const workDir = mkdtempSync(join(tmpdir(), 'wimm-sqlite-migration-'))
  try {
    const dbFile = join(workDir, 'chain.db')
    const chainDb = new Database(dbFile)
    let chainShape: SchemaShape
    try {
      applySqliteMigrationChain(chainDb, migrationsDir)
      chainShape = describeSqliteSchema(chainDb)
    } finally {
      chainDb.close()
    }

    const prismaDdl = diffFromDatabase(dbFile, workDir)
    let migration = isEmptyDdl(prismaDdl) ? '' : injectCheckConstraints(stripForeignKeysPragma(prismaDdl)).trimEnd() + '\n'

    const recreated = tablesCreatedBy(migration)
    const rebuilds = tablesWithStaleChecks(chainShape)
      .filter((table) => chainShape[table] !== undefined && !recreated.has(table))
      .map((table) => rebuildForChecks(table, targetDdl))
    if (rebuilds.length > 0) migration = [migration, ...rebuilds].filter(Boolean).join('\n')

    if (migration === '') return null

    const chainSql = discoverMigrations(migrationsDir).map((m) => m.sql)
    const problems = diffSchemaShapes(shapeOf([targetDdl]), shapeOf([...chainSql, migration]), {
      expected: 'schema.sqlite.prisma',
      actual: 'chain + new migration',
    })
    if (problems.length > 0) {
      throw new Error(
        'The generated migration does not bring the chain to schema.sqlite.prisma; nothing was written:\n' +
          problems.map((p) => `  - ${p}`).join('\n') +
          `\n\nGenerated SQL:\n${migration}`,
      )
    }

    return migration
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

function main(): number {
  const arg = process.argv[2]

  if (arg === '--lock-new') {
    const added = lockNewMigrations()
    console.log(added.length > 0 ? `Locked: ${added.join(', ')}` : 'Every migration is already locked.')
    return 0
  }

  if (!arg || !NAME_PATTERN.test(arg)) {
    console.error('usage: gen:sqlite-migration <snake_case_name> | --lock-new')
    return 1
  }

  const unlocked = discoverMigrations().filter((m) => readChecksumLock()[m.name] === undefined)
  if (unlocked.length > 0) {
    console.error(
      `Refusing to generate: ${unlocked.map((m) => m.name).join(', ')} not locked yet. ` +
        'Finish it first, then run gen:sqlite-migration --lock-new.',
    )
    return 1
  }

  const sql = buildNextMigration()
  if (sql === null) {
    console.log('schema.sqlite.prisma already matches the migration chain; nothing to generate.')
    return 0
  }

  const name = nextMigrationName(
    discoverMigrations().map((m) => m.name),
    arg,
  )
  const dir = join(SQLITE_MIGRATIONS_DIR, name)
  mkdirSync(dir)
  writeFileSync(join(dir, 'migration.sql'), sql, 'utf8')

  const lock = readChecksumLock()
  lock[name] = migrationChecksum(sql)
  writeChecksumLock(lock)

  console.log(`Wrote prisma/migrations-sqlite/${name}/migration.sql and locked its checksum.`)
  return 0
}

if (require.main === module) {
  process.exit(main())
}
