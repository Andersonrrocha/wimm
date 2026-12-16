import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common'
import type { JwtPayload } from '../auth/strategies/jwt.strategy'
import { CurrentUser } from '../common/decorators/current-user.decorator'
import { CreateTransferDto } from './dto/create-transfer.dto'
import { DismissTransferSuggestionsDto } from './dto/dismiss-transfer-suggestions.dto'
import { TransfersService } from './transfers.service'

@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @Get('suggestions')
  suggestions(@CurrentUser() user: JwtPayload) {
    return this.transfersService.suggestionsForUser(user.sub)
  }

  @Post('suggestions/dismiss')
  dismiss(
    @CurrentUser() user: JwtPayload,
    @Body() dto: DismissTransferSuggestionsDto,
  ) {
    return this.transfersService.dismissForUser(user.sub, dto.transactionIds)
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateTransferDto) {
    return this.transfersService.createForUser(user.sub, dto)
  }

  /** Unlinks the legs; never deletes them. */
  @Delete(':id')
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transfersService.deleteForUser(user.sub, id)
  }
}
