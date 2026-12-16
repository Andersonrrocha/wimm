import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator'

export class SavePluggyCredentialsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  clientId!: string

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  clientSecret!: string
}

export class AddPluggyItemDto {
  @IsString()
  @Matches(/^\s*[A-Za-z0-9-]{8,64}\s*$/, { message: 'itemId must be a Pluggy item id' })
  itemId!: string
}

/** `sourceId: null` unlinks the account. */
export class LinkPluggyAccountDto {
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  sourceId!: string | null
}

export class PluggySyncPreviewDto {
  @IsUUID()
  sourceId!: string

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateFrom must be yyyy-mm-dd' })
  dateFrom?: string
}
