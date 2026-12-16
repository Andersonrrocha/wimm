# SQLite migrations (desktop / local profiles)

Every local profile database is built by applying these directories in order,
at boot, by `src/prisma/local/migration-runner.ts`. The runner records each
migration's sha256 and **refuses to boot** a database whose applied migration
no longer matches its file. So:

- **Never edit or delete a migration that has been committed.** Not even
  `0000_baseline`, which is frozen. `migration-checksums.json` records every
  migration's checksum and `assert:parity` fails if one changes.
- **Every schema change is a new migration.**

## Changing the schema

1. Edit `prisma/schema.prisma` (and, for an enum-like column,
   `src/prisma/check-constraints.ts`).
2. Create the PostgreSQL migration as usual (`pnpm --filter @wimm/api run prisma:migrate`).
3. `pnpm --filter @wimm/api run gen:sqlite-schema`
4. `pnpm --filter @wimm/api run gen:sqlite-migration <snake_case_name>`
   writes `NNNN_<name>/migration.sql` and records its checksum. It refuses to
   write anything that would not bring the chain to `schema.sqlite.prisma`.
5. `pnpm --filter @wimm/api run assert:parity`

The generator handles what Prisma does not: it injects CHECK constraints into
every created or rebuilt table, and rebuilds a table whose only change is a
CHECK constraint (Prisma does not model CHECK, so it sees no difference).

## When the generated SQL is not enough

A migration that must move data — a backfill, or rows a tightened CHECK would
reject — is edited by hand **before it is committed**, then its checksum is
re-recorded:

1. Delete its entry from `migration-checksums.json`.
2. Edit `NNNN_<name>/migration.sql`.
3. `pnpm --filter @wimm/api run gen:sqlite-migration --lock-new`
4. `pnpm --filter @wimm/api run assert:parity`

Never use this on a migration that is already on a branch someone else uses
or in a release: put the fix in a new migration instead.

Rules the runner enforces on every migration: no `PRAGMA foreign_keys`
(stripped by the generator; enforcement is off for the whole batch and
`PRAGMA foreign_key_check` runs before commit), and no bare `COMMIT`.
