import { Injectable } from '@nestjs/common'
import {
  parseEnum,
  RecurrenceEndMode,
  RecurrenceFrequency,
  SourceType,
  TransactionKind,
  type ForecastResponse,
} from '@wimm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { toUtcDateKey } from '../recurrences/recurrence-dates'
import { addDays, computeForecast, type CardPayment } from './forecast.util'

/** Enough to hold the bill a payment made today settles, however late. */
const LOOKBACK_DAYS = 62

@Injectable()
export class ForecastService {
  constructor(private readonly prisma: PrismaService) {}

  async forUser(
    userId: string,
    requestedDay?: string,
    now: Date = new Date(),
  ): Promise<ForecastResponse> {
    const today = this.resolveToday(requestedDay, now)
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

    return computeForecast({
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
    })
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
