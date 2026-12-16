import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import {
  fromCents,
  SourceType,
  TransactionKind,
  type Transfer,
  type TransferSuggestionsResponse,
} from '@wimm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { toTransactionDto, type TransactionRow } from '../transactions/transaction.mapper'
import type { CardBillAdjustmentDto, CreateTransferDto } from './dto/create-transfer.dto'
import { suggestTransfers, type CardBillCycle } from './transfer-suggestions.util'

const DAY_MS = 86_400_000

/** How far back suggestions look for unlinked transactions. */
export const SUGGESTION_LOOKBACK_DAYS = 180

type LegRow = TransactionRow & { transferDismissed: boolean }

export function toTransferDto(row: {
  id: string
  fromSourceId: string | null
  toSourceId: string | null
  createdAt: Date
  legs: TransactionRow[]
}): Transfer {
  // EXPENSE (money out) first, so clients can render from -> to in order.
  const legs = [...row.legs].sort((a, b) =>
    a.kind === b.kind ? 0 : a.kind === TransactionKind.EXPENSE ? -1 : 1,
  )
  return {
    id: row.id,
    fromSourceId: row.fromSourceId,
    toSourceId: row.toSourceId,
    legs: legs.map(toTransactionDto),
    createdAt: row.createdAt.toISOString(),
  }
}

function utcDayBounds(isoDate: string): { gte: Date; lt: Date } {
  const d = new Date(isoDate)
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Invalid due date')
  const gte = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  return { gte, lt: new Date(gte.getTime() + DAY_MS) }
}

/** Purchases minus refunds: what a bill holds before any payment. */
function billTotalCents(rows: ReadonlyArray<{ kind: string; amountCents: number }>): number {
  return rows.reduce(
    (sum, r) => (r.kind === TransactionKind.EXPENSE ? sum + r.amountCents : sum - r.amountCents),
    0,
  )
}

@Injectable()
export class TransfersService {
  constructor(private readonly prisma: PrismaService) {}

  async suggestionsForUser(userId: string): Promise<TransferSuggestionsResponse> {
    const since = new Date(Date.now() - SUGGESTION_LOOKBACK_DAYS * DAY_MS)
    const rows = await this.prisma.transaction.findMany({
      where: {
        userId,
        transferId: null,
        transferDismissed: false,
        isProjected: false,
        sourceId: { not: null },
        occurredAt: { gte: since },
      },
      include: { source: { select: { type: true } } },
    })
    if (rows.length === 0) return { items: [] }

    const cards = await this.prisma.source.findMany({
      where: { userId, type: SourceType.CREDIT_CARD },
      select: { id: true },
    })
    // A debit pays a bill due up to a week before it (late payment).
    const cycles =
      cards.length === 0
        ? []
        : await this.cardBillCycles(
            userId,
            cards.map((c) => c.id),
            new Date(since.getTime() - 30 * DAY_MS),
          )

    const raw = suggestTransfers(
      rows.map((r) => ({
        id: r.id,
        sourceId: r.sourceId as string,
        sourceType: r.source?.type ?? SourceType.MANUAL,
        kind: r.kind,
        amountCents: r.amountCents,
        occurredAt: r.occurredAt,
        description: r.description,
      })),
      cycles,
    )

    const byId = new Map(rows.map((r) => [r.id, r]))
    const dto = (id: string | null) => {
      const row = id ? byId.get(id) : undefined
      return row ? toTransactionDto(row) : null
    }
    return {
      items: raw.map((s) => ({
        reason: s.reason,
        fromTransaction: dto(s.fromId),
        toTransaction: dto(s.toId),
        fromSourceId: s.fromSourceId,
        toSourceId: s.toSourceId,
        ...(s.cardBill
          ? {
              cardBill: {
                sourceId: s.cardBill.sourceId,
                dueDate: s.cardBill.dueDate.toISOString(),
                purchasesTotal: fromCents(s.cardBill.totalCents),
                difference: fromCents(s.cardBill.differenceCents),
              },
            }
          : {}),
      })),
    }
  }

  async createForUser(userId: string, dto: CreateTransferDto): Promise<Transfer> {
    if (!dto.fromTransactionId && !dto.toTransactionId) {
      throw new BadRequestException('A transfer needs at least one transaction')
    }
    if (dto.fromTransactionId && dto.fromTransactionId === dto.toTransactionId) {
      throw new BadRequestException('A transfer needs two different transactions')
    }

    const fromLeg = dto.fromTransactionId
      ? await this.loadLeg(userId, dto.fromTransactionId, TransactionKind.EXPENSE)
      : null
    const toLeg = dto.toTransactionId
      ? await this.loadLeg(userId, dto.toTransactionId, TransactionKind.INCOME)
      : null

    const fromSourceId = await this.resolveSide(userId, fromLeg, dto.fromSourceId)
    const toSourceId = await this.resolveSide(userId, toLeg, dto.toSourceId)
    if (fromSourceId === toSourceId) {
      throw new BadRequestException('A transfer moves money between two different sources')
    }
    if (fromLeg && toLeg && fromLeg.amountCents !== toLeg.amountCents) {
      throw new BadRequestException('Both legs of a transfer must have the same amount')
    }

    const adjustment = dto.cardBillAdjustment
      ? await this.buildCardBillAdjustment(userId, fromLeg, toSourceId, dto.cardBillAdjustment)
      : null

    const legIds = [fromLeg?.id, toLeg?.id].filter((id): id is string => id != null)
    const created = await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.transfer.create({
        data: { userId, fromSourceId, toSourceId },
      })
      // Re-checked inside the transaction: a concurrent request may have
      // linked one of these rows since `loadLeg` read it.
      const linked = await tx.transaction.updateMany({
        where: { id: { in: legIds }, userId, transferId: null },
        data: { transferId: transfer.id, transferDismissed: false },
      })
      if (linked.count !== legIds.length) {
        throw new ConflictException('Transaction is already part of a transfer')
      }
      if (adjustment) await tx.transaction.create({ data: adjustment })
      return tx.transfer.findUniqueOrThrow({
        where: { id: transfer.id },
        include: { legs: true },
      })
    })
    return toTransferDto(created)
  }

  /** Unlinks the legs (they become ordinary income/expense again); never deletes them. */
  async deleteForUser(userId: string, id: string): Promise<void> {
    const transfer = await this.prisma.transfer.findFirst({ where: { id, userId } })
    if (!transfer) throw new NotFoundException('Transfer not found')
    await this.prisma.$transaction(async (tx) => {
      await tx.transaction.updateMany({
        where: { transferId: id, userId },
        data: { transferId: null },
      })
      await tx.transfer.delete({ where: { id } })
    })
  }

  async dismissForUser(userId: string, transactionIds: string[]) {
    const result = await this.prisma.transaction.updateMany({
      where: { userId, id: { in: transactionIds }, transferId: null },
      data: { transferDismissed: true },
    })
    return { updated: result.count }
  }

  private async cardBillCycles(
    userId: string,
    cardIds: string[],
    dueFrom: Date,
  ): Promise<CardBillCycle[]> {
    const groups = await this.prisma.transaction.groupBy({
      by: ['sourceId', 'expectedDueDate', 'kind'],
      where: {
        userId,
        sourceId: { in: cardIds },
        transferId: null,
        expectedDueDate: { gte: dueFrom },
      },
      _sum: { amountCents: true },
    })
    const byBill = new Map<string, CardBillCycle>()
    for (const g of groups) {
      if (!g.sourceId || !g.expectedDueDate) continue
      const key = `${g.sourceId}:${g.expectedDueDate.toISOString()}`
      const cycle =
        byBill.get(key) ??
        { sourceId: g.sourceId, dueDate: g.expectedDueDate, totalCents: 0 }
      const cents = g._sum.amountCents ?? 0
      cycle.totalCents += g.kind === TransactionKind.EXPENSE ? cents : -cents
      byBill.set(key, cycle)
    }
    return [...byBill.values()]
  }

  private async loadLeg(userId: string, id: string, kind: TransactionKind): Promise<LegRow> {
    const row = await this.prisma.transaction.findFirst({ where: { id, userId } })
    if (!row) throw new BadRequestException('Invalid transaction')
    if (row.kind !== kind) {
      throw new BadRequestException(
        kind === TransactionKind.EXPENSE
          ? 'The paying leg of a transfer must be an expense'
          : 'The receiving leg of a transfer must be income',
      )
    }
    if (row.transferId) throw new ConflictException('Transaction is already part of a transfer')
    if (row.isProjected) {
      throw new BadRequestException('A projected installment cannot be part of a transfer')
    }
    if (!row.sourceId) throw new BadRequestException('A transfer leg needs a source')
    return row
  }

  private async resolveSide(
    userId: string,
    leg: LegRow | null,
    sourceId: string | undefined,
  ): Promise<string> {
    if (leg) {
      if (sourceId && sourceId !== leg.sourceId) {
        throw new BadRequestException("The source does not match its transaction's source")
      }
      return leg.sourceId as string
    }
    if (!sourceId) {
      throw new BadRequestException('Name the source on the side without a transaction')
    }
    const source = await this.prisma.source.findFirst({ where: { id: sourceId, userId } })
    if (!source) throw new BadRequestException('Invalid source')
    return source.id
  }

  /**
   * The row that makes a card bill add up to what was paid for it: whatever
   * the payment covers beyond the purchases imported for that bill. Only a
   * positive gap is recorded -- a payment smaller than the purchases is a
   * partial payment or a missing import, not an expense.
   */
  private async buildCardBillAdjustment(
    userId: string,
    fromLeg: LegRow | null,
    cardId: string,
    adjustment: CardBillAdjustmentDto,
  ): Promise<Prisma.TransactionUncheckedCreateInput> {
    if (!fromLeg) {
      throw new BadRequestException('A card bill adjustment needs the paying transaction')
    }
    const card = await this.prisma.source.findFirst({ where: { id: cardId, userId } })
    if (card?.type !== SourceType.CREDIT_CARD) {
      throw new BadRequestException('A card bill adjustment needs a credit card as the receiving source')
    }
    const billRows = await this.prisma.transaction.findMany({
      where: {
        userId,
        sourceId: cardId,
        transferId: null,
        expectedDueDate: utcDayBounds(adjustment.dueDate),
      },
      orderBy: { occurredAt: 'desc' },
    })
    const latest = billRows[0]
    if (!latest) throw new BadRequestException('No imported purchases for that card bill')

    const gapCents = fromLeg.amountCents - billTotalCents(billRows)
    if (gapCents <= 0) {
      throw new BadRequestException(
        'The payment does not exceed the imported purchases, so there is nothing to adjust',
      )
    }
    return {
      userId,
      sourceId: cardId,
      kind: TransactionKind.EXPENSE,
      amountCents: gapCents,
      description: adjustment.description.trim(),
      occurredAt: latest.occurredAt,
      billingCycleMonth: latest.billingCycleMonth,
      billingCycleYear: latest.billingCycleYear,
      expectedDueDate: latest.expectedDueDate,
    }
  }
}
