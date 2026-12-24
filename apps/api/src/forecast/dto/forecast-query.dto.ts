import { IsOptional, Matches } from 'class-validator'

export class ForecastQueryDto {
  /** The user's calendar day, which can differ from the server's (UTC) one. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'today must be yyyy-mm-dd' })
  today?: string
}
