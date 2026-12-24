import { Type } from 'class-transformer'
import { IsInt, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator'
import { ForecastQueryDto } from './forecast-query.dto'

export const MAX_INSTALLMENTS = 24

export class SimulationQueryDto extends ForecastQueryDto {
  /** Full price, before splitting it. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  // int4's ceiling in cents, as for a recorded transaction.
  @Max(21474836.47)
  amount!: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_INSTALLMENTS)
  installments?: number

  @IsUUID()
  sourceId!: string
}
