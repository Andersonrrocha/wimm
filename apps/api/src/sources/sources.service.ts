import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { SourceType, toCents, type Source } from '@wimm/shared'
import { PrismaService } from '../prisma/prisma.service'
import type { CreateSourceDto } from './dto/create-source.dto'
import type { SetSourceBalanceDto } from './dto/set-source-balance.dto'
import type { UpdateSourceDto } from './dto/update-source.dto'
import { toSourceDto } from './source.mapper'

const DAY_MS = 86_400_000
const NO_BALANCE = { balanceCents: null, balanceAsOf: null, balanceSetAt: null }

@Injectable()
export class SourcesService {
  constructor(private readonly prisma: PrismaService) {}

  private assertCreditCardBillingDays(
    closingDay: number | null | undefined,
    dueDay: number | null | undefined,
  ): void {
    if (
      closingDay == null ||
      dueDay == null ||
      closingDay < 1 ||
      closingDay > 31 ||
      dueDay < 1 ||
      dueDay > 31
    ) {
      throw new BadRequestException(
        'Credit card sources require closingDay and dueDay between 1 and 31.',
      )
    }
  }

  async findAllForUser(userId: string): Promise<Source[]> {
    const rows = await this.prisma.source.findMany({
      where: { userId },
      orderBy: { name: 'asc' },
    })
    return rows.map(toSourceDto)
  }

  async findOneForUser(userId: string, id: string): Promise<Source> {
    return toSourceDto(await this.findRowForUser(userId, id))
  }

  private async findRowForUser(userId: string, id: string) {
    const row = await this.prisma.source.findFirst({
      where: { id, userId },
    })
    if (!row) throw new NotFoundException('Source not found')
    return row
  }

  async createForUser(userId: string, dto: CreateSourceDto): Promise<Source> {
    if (dto.type === SourceType.CREDIT_CARD) {
      this.assertCreditCardBillingDays(dto.closingDay, dto.dueDay)
    } else if (dto.closingDay != null || dto.dueDay != null) {
      throw new BadRequestException(
        'closingDay and dueDay are only allowed for credit card sources.',
      )
    }

    try {
      const created = await this.prisma.source.create({
        data: {
          userId,
          name: dto.name.trim(),
          type: dto.type,
          closingDay:
            dto.type === SourceType.CREDIT_CARD ? dto.closingDay! : null,
          dueDay: dto.type === SourceType.CREDIT_CARD ? dto.dueDay! : null,
        },
      })
      return toSourceDto(created)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('A source with this name already exists')
      }
      throw e
    }
  }

  async updateForUser(userId: string, id: string, dto: UpdateSourceDto): Promise<Source> {
    const existing = await this.findRowForUser(userId, id)
    const nextType = dto.type ?? existing.type
    const nextName = dto.name !== undefined ? dto.name.trim() : existing.name

    let closingDay: number | null = existing.closingDay
    let dueDay: number | null = existing.dueDay

    const billingTouched =
      dto.closingDay !== undefined ||
      dto.dueDay !== undefined ||
      dto.type !== undefined

    if (billingTouched) {
      if (nextType === SourceType.CREDIT_CARD) {
        const c =
          dto.closingDay !== undefined ? dto.closingDay : existing.closingDay
        const d = dto.dueDay !== undefined ? dto.dueDay : existing.dueDay
        this.assertCreditCardBillingDays(c, d)
        closingDay = c
        dueDay = d
      } else {
        if (dto.closingDay !== undefined || dto.dueDay !== undefined) {
          throw new BadRequestException(
            'closingDay and dueDay are only allowed for credit card sources.',
          )
        }
        closingDay = null
        dueDay = null
      }
    }

    try {
      const updated = await this.prisma.source.update({
        where: { id },
        data: {
          name: nextName,
          type: nextType,
          closingDay,
          dueDay,
          // A card has a bill, not a balance.
          ...(nextType === SourceType.CREDIT_CARD ? NO_BALANCE : {}),
        },
      })
      return toSourceDto(updated)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('A source with this name already exists')
      }
      throw e
    }
  }

  /** States (or, with a null balance, forgets) what an account holds on a day. */
  async setBalanceForUser(
    userId: string,
    id: string,
    dto: SetSourceBalanceDto,
    now: Date = new Date(),
  ): Promise<Source> {
    const existing = await this.findRowForUser(userId, id)
    if (existing.type === SourceType.CREDIT_CARD) {
      throw new BadRequestException('Credit card sources have no balance.')
    }

    const updated = await this.prisma.source.update({
      where: { id },
      data:
        dto.balance === null
          ? NO_BALANCE
          : {
              balanceCents: toCents(dto.balance),
              balanceAsOf: this.balanceDay(dto.asOf, now),
              balanceSetAt: now,
            },
    })
    return toSourceDto(updated)
  }

  private balanceDay(asOf: string | undefined, now: Date): Date {
    const day = new Date(`${asOf ?? now.toISOString().slice(0, 10)}T00:00:00.000Z`)
    // `new Date` rolls 2026-02-30 over instead of rejecting it.
    if (Number.isNaN(day.getTime()) || (asOf && day.toISOString().slice(0, 10) !== asOf)) {
      throw new BadRequestException('asOf is not a valid date')
    }
    // One day of slack: the client's calendar day can be ahead of UTC.
    if (day.getTime() > now.getTime() + DAY_MS) {
      throw new BadRequestException('asOf cannot be in the future')
    }
    return day
  }

  async deleteForUser(userId: string, id: string) {
    await this.findRowForUser(userId, id)
    await this.prisma.source.delete({ where: { id } })
  }
}
