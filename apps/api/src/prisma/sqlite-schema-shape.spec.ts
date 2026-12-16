import { describeSqliteSchema, diffSchemaShapes, extractCheckClauses } from './sqlite-schema-shape'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require('better-sqlite3')

function shapeOf(sql: string) {
  const db = new Database(':memory:')
  try {
    db.exec(sql)
    return describeSqliteSchema(db)
  } finally {
    db.close()
  }
}

describe('extractCheckClauses', () => {
  it('captures nested parentheses whole', () => {
    expect(extractCheckClauses(`CREATE TABLE "T" ("a" TEXT CHECK ("a" IS NULL OR "a" IN ('X', 'Y')), "b" INT)`)).toEqual([
      `CHECK ("a" IS NULL OR "a" IN ('X', 'Y'))`,
    ])
  })
})

describe('describeSqliteSchema + diffSchemaShapes', () => {
  it('treats a column added with ALTER TABLE as equal to the same column created in place', () => {
    // The reason this module exists: SQLite appends an added column to the
    // stored CREATE TABLE text, so the incremental chain and a from-scratch
    // schema can never be compared as text.
    const fromScratch = shapeOf(`CREATE TABLE "T" ("a" TEXT NOT NULL, "b" INTEGER);`)
    const incremental = shapeOf(`CREATE TABLE "T" ("a" TEXT NOT NULL); ALTER TABLE "T" ADD COLUMN "b" INTEGER;`)
    expect(diffSchemaShapes(fromScratch, incremental)).toEqual([])
  })

  it('reports a CHECK clause a rebuild lost', () => {
    const constrained = shapeOf(`CREATE TABLE "T" ("a" TEXT NOT NULL CHECK ("a" IN ('X')));`)
    const rebuiltWithout = shapeOf(
      `CREATE TABLE "T" ("a" TEXT NOT NULL CHECK ("a" IN ('X')));
       CREATE TABLE "new_T" ("a" TEXT NOT NULL); INSERT INTO "new_T" SELECT * FROM "T";
       DROP TABLE "T"; ALTER TABLE "new_T" RENAME TO "T";`,
    )
    expect(diffSchemaShapes(constrained, rebuiltWithout)).toEqual([
      `table "T" checks: only in expected: CHECK ("a" IN ('X'))`,
    ])
  })

  it('reports an index the other side lacks, a column type change and a missing table', () => {
    const expected = shapeOf(`CREATE TABLE "T" ("a" TEXT); CREATE INDEX "T_a_idx" ON "T"("a"); CREATE TABLE "U" ("x" INT);`)
    const actual = shapeOf(`CREATE TABLE "T" ("a" INTEGER);`)
    expect(diffSchemaShapes(expected, actual)).toEqual([
      'table "T" columns: only in expected: a TEXT notnull=0 default=NULL pk=0',
      'table "T" columns: only in actual: a INTEGER notnull=0 default=NULL pk=0',
      'table "T" indexes: only in expected: CREATE INDEX "T_a_idx" ON "T"("a")',
      'table "U" exists only in expected',
    ])
  })

  it('ignores the migration ledger', () => {
    const shape = shapeOf(`CREATE TABLE "_prisma_migrations" ("id" TEXT); CREATE TABLE "T" ("a" TEXT);`)
    expect(Object.keys(shape)).toEqual(['T'])
  })
})
