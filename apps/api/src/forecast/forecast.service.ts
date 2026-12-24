import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  parseEnum,
  RecurrenceEndMode,
  RecurrenceFrequency,
  SourceType,
  toCents,
  TransactionKind,
  type ForecastResponse,
  type ForecastSimulationResponse,
} from '@wimm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { toUtcDateKey } from '../recurrences/recurrence-dates'
import type { SimulationQueryDto } from './dto/simulation-query.dto'
import { addDays, computeForecast, type CardPayment, type ForecastInput } from './forecast.util'
import { simulatePurchase, type EverydayRow } from './simulation.util'

/** Enough to hold the bill a payment made today settles, however late. */
const LOOKBACK_DAYS = 62
/** Full months behind the average of everyday spending. */
const EVERYDAY_MONTHS = 3

@Injectable()
export class ForecastService {
  constructor(private readonly prisma: PrismaService) {}

  async forUser(
    userId: string,
    requestedDay?: string,
    now: Date = new Date(),
  ): Promise<ForecastResponse> {
    return computeForecast(await this.load(userId, this.resolveToday(requestedDay, now), now))
  }

  async simulateForUser(
    userId: string,
    query: SimulationQueryDto,
    now: Date = new Date(),
  ): Promise<ForecastSimulationResponse> {
    const installments = query.installments ?? 1
    const input = await this.load(userId, this.resolveToday(query.today, now), now)
    const source = input.sources.find((s) => s.id === query.sourceId)
    if (!source) throw new NotFoundException('Source not found')
    if (source.type !== SourceType.CREDIT_CARD) {
      if (installments > 1) throw new BadRequestException('Only a card purchase has installments')
    } else if (source.closingDay == null || source.dueDay == null) {
      throw new BadRequestException('Credit card source is missing closingDay or dueDay')
    }
    return simulatePurchase(
      input,
      { source, amountCents: toCents(query.amount), installments },
      await this.everydayRows(userId, input),
    )
  }

  /** Spending of the last full months that no recurrence or installment explains. */
  private async everydayRows(userId: string, input: ForecastInput): Promise<EverydayRow[]> {
    const [year, month] = input.today.split('-').map(Number)
    const rows = await this.prisma.transaction.findMany({
      where: {
        userId,
        transferId: null,
        recurrenceId: null,
        installmentTotal: null,
        occurredAt: {
          gte: new Date(Date.UTC(year!, month! - 1 - EVERYDAY_MONTHS, 1)),
          lt: new Date(Date.UTC(year!, month! - 1, 1)),
        },
      },
      select: {
        sourceId: true,
        kind: true,
        amountCents: true,
        occurredAt: true,
        description: true,
      },
    })
    const cardIds = new Set(
      input.sources.filter((s) => s.type === SourceType.CREDIT_CARD).map((s) => s.id),
    )
    // An imported rent is the same rent the recurrence already predicts.
    const recurring = new Set(input.recurrences.map((r) => r.description.trim().toLowerCase()))
    return rows
      .map((r) => ({ ...r, kind: parseEnum(TransactionKind, r.kind, 'kind') }))
      .filter(
        (r) =>
          !recurring.has(r.description.trim().toLowerCase()) &&
          // Income on a card is a refund; elsewhere it is not spending.
          (r.kind === TransactionKind.EXPENSE || (r.sourceId !== null && cardIds.has(r.sourceId))),
      )
  }

  private async load(userId: string, today: string, now: Date): Promise<ForecastInput> {
    const sources = await this.prisma.source.findMany({
      where: { userId },
      orderBy: { name: 'asc' },
    })
    const cardIds = sources.filter((s) => s.type === SourceType.CREDIT_CARD).map((s) => s.id)
    const oldestBalance = sources
      .flatMap((s) => (s.balanceAsOf ? [toUtcDateKey(s.balanceAsOf)] : []))
      .reduce((a, b) => (a < b ? a : b), today)
    const lookback = addDays(today, -LOOKBACK_DAYS)
    const since = new Date(`${oldestBalance < lookback ? oldestBalance : lookback}T00:00:00.000Z`)

    const [rows, recurrences, payments] = await Promise.all([
      this.prisma.transaction.findMany({
        where: {
          userId,
          OR: [
            { sourceId: { in: cardIds }, expectedDueDate: { gte: since } },
            { sourceId: null, occurredAt: { gte: since } },
            { sourceId: { notIn: cardIds }, occurredAt: { gte: since } },
          ],
        },
        orderBy: { occurredAt: 'asc' },
      }),
      this.prisma.recurrence.findMany({
        where: { userId, active: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.transfer.findMany({
        where: {
          userId,
          toSourceId: { in: cardIds },
          legs: { some: { occurredAt: { gte: since } } },
        },
        include: { legs: true },
      }),
    ])

    const cardPayments: CardPayment[] = payments.flatMap((p) => {
      // The account side is what left; a card-only payment has just the other.
      const leg = p.legs.find((l) => l.kind === TransactionKind.EXPENSE) ?? p.legs[0]
      return leg && p.toSourceId
        ? [{ cardId: p.toSourceId, amountCents: leg.amountCents, paidAt: leg.occurredAt }]
        : []
    })

    return {
      today,
      now,
      sources,
      transactions: rows.map((r) => ({
        ...r,
        kind: parseEnum(TransactionKind, r.kind, 'kind'),
        isManual: r.importBatchId === null && r.recurrenceId === null,
      })),
      recurrences: recurrences.map((r) => ({
        ...r,
        kind: parseEnum(TransactionKind, r.kind, 'kind'),
        frequency: parseEnum(RecurrenceFrequency, r.frequency, 'frequency'),
        endMode: parseEnum(RecurrenceEndMode, r.endMode, 'endMode'),
      })),
      generatedFingerprints: new Set(
        rows.flatMap((r) => (r.recurrenceId && r.fingerprint ? [r.fingerprint] : [])),
      ),
      cardPayments,
    }
  }

  /** The client's day when it is a plausible "today", else the UTC one. */
  private resolveToday(requested: string | undefined, now: Date): string {
    const utcToday = toUtcDateKey(now)
    if (!requested) return utcToday
    return requested >= addDays(utcToday, -1) && requested <= addDays(utcToday, 1)
      ? requested
      : utcToday
  }
}
