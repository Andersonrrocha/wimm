import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common'
import type { JwtPayload } from '../../auth/strategies/jwt.strategy'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import {
  AddPluggyItemDto,
  LinkPluggyAccountDto,
  PluggySyncPreviewDto,
  SavePluggyCredentialsDto,
} from './dto/pluggy.dto'
import { PluggySyncService } from './pluggy-sync.service'

/**
 * Meu Pluggy as an import source. A sync returns an import preview; the user
 * commits it through `POST /imports/commit` like a file import.
 */
@Controller('imports/pluggy')
export class PluggySyncController {
  constructor(private readonly pluggy: PluggySyncService) {}

  @Get()
  status(@CurrentUser() user: JwtPayload) {
    return this.pluggy.status(user.sub)
  }

  /** Running bills of the linked cards, read live and never stored. */
  @Get('open-bills')
  openBills(@CurrentUser() user: JwtPayload) {
    return this.pluggy.openBills(user.sub)
  }

  @Put('credentials')
  saveCredentials(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SavePluggyCredentialsDto,
  ) {
    return this.pluggy.saveCredentials(user.sub, {
      clientId: dto.clientId.trim(),
      clientSecret: dto.clientSecret.trim(),
    })
  }

  @Delete('credentials')
  clearCredentials(@CurrentUser() user: JwtPayload) {
    return this.pluggy.clearCredentials(user.sub)
  }

  @Post('items')
  addItem(@CurrentUser() user: JwtPayload, @Body() dto: AddPluggyItemDto) {
    return this.pluggy.addItem(user.sub, dto.itemId)
  }

  @Post('items/:id/check')
  recheckItem(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.pluggy.recheckItem(user.sub, id)
  }

  @Delete('items/:id')
  removeItem(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.pluggy.removeItem(user.sub, id)
  }

  @Put('accounts/:id')
  linkAccount(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkPluggyAccountDto,
  ) {
    return this.pluggy.linkAccount(user.sub, id, dto.sourceId)
  }

  @Post('preview')
  preview(@CurrentUser() user: JwtPayload, @Body() dto: PluggySyncPreviewDto) {
    return this.pluggy.preview(user.sub, dto.sourceId, dto.dateFrom)
  }
}
