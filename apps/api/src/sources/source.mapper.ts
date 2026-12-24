import { fromCents, parseEnum, SourceType, type Source } from '@wimm/shared'

export type SourceRow = {
  id: string
  userId: string
  name: string
  type: string
  closingDay: number | null
  dueDay: number | null
  balanceCents: number | null
  balanceAsOf: Date | null
  createdAt: Date
  updatedAt: Date
}

export function toSourceDto(row: SourceRow): Source {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    type: parseEnum(SourceType, row.type, 'type'),
    closingDay: row.closingDay,
    dueDay: row.dueDay,
    balance: row.balanceCents === null ? null : fromCents(row.balanceCents),
    balanceAsOf: row.balanceAsOf ? row.balanceAsOf.toISOString().slice(0, 10) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}
