/**
 * A structural description of a SQLite schema, read from SQLite itself.
 *
 * Two databases can hold the same schema while their `sqlite_master` text
 * differs: `ALTER TABLE ... ADD COLUMN` appends the column to the end of the
 * stored `CREATE TABLE` text, where a from-scratch `CREATE TABLE` would have
 * placed it among the others. So the incremental chain (`0000_baseline` +
 * `0001_...` + ...) and a from-scratch regeneration of the schema can never be
 * compared as text. They are compared as this shape instead: per table, its
 * columns, foreign keys, CHECK clauses and indexes -- each as an order-free,
 * sorted list, because column order and declaration order do not change what
 * a query can store or read.
 *
 * Everything here asks SQLite (`PRAGMA table_info`, `PRAGMA
 * foreign_key_list`, `sqlite_master`) rather than parsing migration files,
 * so the shape is the database's real property, not its textual one.
 */

/** The minimal surface of a `better-sqlite3` handle this module needs. */
export interface SqliteReader {
  prepare(sql: string): { all(...params: unknown[]): unknown[] }
}

export interface TableShape {
  columns: string[]
  foreignKeys: string[]
  checks: string[]
  indexes: string[]
}

export type SchemaShape = Record<string, TableShape>

/** Tables that are bookkeeping, not schema: SQLite's own and Prisma's migration ledger. */
function isSchemaTable(name: string): boolean {
  return !name.startsWith('sqlite_') && name !== '_prisma_migrations'
}

function normalizeWhitespace(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim()
}

/**
 * Every `CHECK (...)` clause in a `CREATE TABLE` statement, with balanced
 * parentheses -- a clause like `CHECK ("x" IN ('A', 'B'))` nests.
 */
export function extractCheckClauses(createTableSql: string): string[] {
  const clauses: string[] = []
  let from = 0
  for (;;) {
    const start = createTableSql.indexOf('CHECK (', from)
    if (start === -1) return clauses
    let depth = 0
    let end = start + 'CHECK '.length
    for (; end < createTableSql.length; end++) {
      const ch = createTableSql[end]
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) break
      }
    }
    clauses.push(normalizeWhitespace(createTableSql.slice(start, end + 1)))
    from = end + 1
  }
}

export function describeSqliteSchema(db: SqliteReader): SchemaShape {
  const tables = db
    .prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name`)
    .all() as { name: string; sql: string }[]

  const indexes = db
    .prepare(`SELECT tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL`)
    .all() as { tbl_name: string; sql: string }[]

  const shape: SchemaShape = {}
  for (const table of tables) {
    if (!isSchemaTable(table.name)) continue

    const columns = (
      db.prepare(`SELECT * FROM pragma_table_info(?)`).all(table.name) as {
        name: string
        type: string
        notnull: number
        dflt_value: string | null
        pk: number
      }[]
    ).map((c) => `${c.name} ${c.type} notnull=${c.notnull} default=${c.dflt_value ?? 'NULL'} pk=${c.pk}`)

    const foreignKeys = (
      db.prepare(`SELECT * FROM pragma_foreign_key_list(?)`).all(table.name) as {
        table: string
        from: string
        to: string
        on_update: string
        on_delete: string
      }[]
    ).map((fk) => `${fk.from} -> ${fk.table}.${fk.to} on_update=${fk.on_update} on_delete=${fk.on_delete}`)

    shape[table.name] = {
      columns: columns.sort(),
      foreignKeys: foreignKeys.sort(),
      checks: extractCheckClauses(table.sql).sort(),
      indexes: indexes
        .filter((i) => i.tbl_name === table.name)
        .map((i) => normalizeWhitespace(i.sql))
        .sort(),
    }
  }
  return shape
}

/**
 * Every difference between two shapes, as human-readable lines naming the
 * table and the aspect that differs. Empty when the schemas are equivalent.
 */
export function diffSchemaShapes(expected: SchemaShape, actual: SchemaShape, labels = { expected: 'expected', actual: 'actual' }): string[] {
  const problems: string[] = []
  const tables = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()

  for (const table of tables) {
    const e = expected[table]
    const a = actual[table]
    if (!e) {
      problems.push(`table "${table}" exists only in ${labels.actual}`)
      continue
    }
    if (!a) {
      problems.push(`table "${table}" exists only in ${labels.expected}`)
      continue
    }
    for (const aspect of ['columns', 'foreignKeys', 'checks', 'indexes'] as const) {
      const missing = multisetDifference(e[aspect], a[aspect])
      const extra = multisetDifference(a[aspect], e[aspect])
      for (const item of missing) problems.push(`table "${table}" ${aspect}: only in ${labels.expected}: ${item}`)
      for (const item of extra) problems.push(`table "${table}" ${aspect}: only in ${labels.actual}: ${item}`)
    }
  }
  return problems
}

/** Items of `left` not matched one-for-one in `right` (duplicates count). */
function multisetDifference(left: string[], right: string[]): string[] {
  const remaining = [...right]
  const out: string[] = []
  for (const item of left) {
    const i = remaining.indexOf(item)
    if (i === -1) out.push(item)
    else remaining.splice(i, 1)
  }
  return out
}
