/**
 * The SQLite migration chain: the ordered list of `migrations-sqlite/<name>/migration.sql`
 * files every local database is built from.
 *
 * `0000_baseline` is frozen. Every schema change after it is its own
 * incremental migration (`0001_...`, `0002_...`), authored by
 * `scripts/generate-sqlite-migration.ts`. A database is therefore described
 * by the *whole chain*, never by the baseline alone -- which is why discovery
 * lives here, shared by the boot-time runner (`migration-runner.ts`), the
 * authoring and parity scripts, and every spec that needs a real schema.
 *
 * Discovery and application deliberately share one implementation: if a spec
 * built its database one way and the runner another, the specs could pass
 * against a schema no user ever has.
 */
import { createHash } from 'crypto'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

/**
 * The committed chain. Resolves the same from `src/prisma/local/` (ts-jest,
 * tsx) and from `dist/prisma/local/` (the built package the desktop app
 * loads): both sit three levels below `apps/api/`.
 */
export const SQLITE_MIGRATIONS_DIR = join(__dirname, '../../../prisma/migrations-sqlite')

export interface DiscoveredMigration {
  name: string
  sql: string
  checksum: string
}

/** sha256 of a migration's exact bytes -- the value `_prisma_migrations.checksum` records. */
export function migrationChecksum(sql: string): string {
  return createHash('sha256').update(sql).digest('hex')
}

/**
 * Discovers migrations by directory name under `migrationsDir`, sorted
 * lexicographically -- the zero-padded numeric prefix makes that the order
 * they were authored in. Each migration directory must contain a
 * `migration.sql` file; its sha256 checksum is computed here once and reused
 * both for drift detection and for the row recorded on successful apply.
 * Files at the top level (the lock and checksum files, the README) are not
 * migrations and are ignored.
 */
export function discoverMigrations(migrationsDir: string = SQLITE_MIGRATIONS_DIR): DiscoveredMigration[] {
  const names = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  return names.map((name) => {
    const sqlPath = join(migrationsDir, name, 'migration.sql')
    let sql: string
    try {
      sql = readFileSync(sqlPath, 'utf8')
    } catch (err) {
      throw new Error(
        `Migration "${name}" is missing its migration.sql file at ${sqlPath}: ${(err as Error).message}`,
      )
    }
    return { name, sql, checksum: migrationChecksum(sql) }
  })
}

/** The minimal surface of a `better-sqlite3` handle this module needs. */
export interface SqlExecutor {
  exec(sql: string): unknown
}

/**
 * Executes every migration in the chain against `db`, in order, with no
 * bookkeeping -- for specs and tooling that need "a database with the current
 * schema". A user's database is never built this way: boot goes through
 * `applyPendingMigrations`, which adds the transaction, snapshot and
 * checksum guarantees this deliberately skips.
 */
export function applySqliteMigrationChain(
  db: SqlExecutor,
  migrationsDir: string = SQLITE_MIGRATIONS_DIR,
): string[] {
  const migrations = discoverMigrations(migrationsDir)
  for (const migration of migrations) {
    db.exec(migration.sql)
  }
  return migrations.map((m) => m.name)
}
