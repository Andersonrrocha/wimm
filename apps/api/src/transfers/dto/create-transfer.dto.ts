import { Type } from 'class-transformer'
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator'

export class CardBillAdjustmentDto {
  @IsDateString()
  dueDate!: string

  @IsString()
  @MinLength(1)
  @MaxLength(512)
  description!: string
}

export class CreateTransferDto {
  @IsOptional()
  @IsUUID()
  fromTransactionId?: string

  @IsOptional()
  @IsUUID()
  toTransactionId?: string

  @IsOptional()
  @IsUUID()
  fromSourceId?: string

  @IsOptional()
  @IsUUID()
  toSourceId?: string

  @IsOptional()
  @ValidateNested()
  @Type(() => CardBillAdjustmentDto)
  cardBillAdjustment?: CardBillAdjustmentDto
}
