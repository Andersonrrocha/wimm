import { IsNumber, IsOptional, Matches, Max, Min, ValidateIf } from 'class-validator'

export class SetSourceBalanceDto {
  /** Null forgets the balance. Zero and negative (overdraft) are valid. */
  @ValidateIf((dto: SetSourceBalanceDto) => dto.balance !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  // int4's range in cents, like CreateTransactionDto.amount.
  @Min(-21474836.47)
  @Max(21474836.47)
  balance!: number | null

  /** Calendar day the balance refers to, in the user's timezone. Defaults to today (UTC). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'asOf must be yyyy-mm-dd' })
  asOf?: string
}
