import { ArrayMaxSize, ArrayMinSize, IsUUID } from 'class-validator'

export class DismissTransferSuggestionsDto {
  @IsUUID('4', { each: true })
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  transactionIds!: string[]
}
