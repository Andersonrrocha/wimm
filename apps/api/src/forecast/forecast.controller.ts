import { Controller, Get, Query } from '@nestjs/common'
import type { JwtPayload } from '../auth/strategies/jwt.strategy'
import { CurrentUser } from '../common/decorators/current-user.decorator'
import { ForecastQueryDto } from './dto/forecast-query.dto'
import { ForecastService } from './forecast.service'

@Controller('forecast')
export class ForecastController {
  constructor(private readonly forecastService: ForecastService) {}

  @Get()
  get(@CurrentUser() user: JwtPayload, @Query() query: ForecastQueryDto) {
    return this.forecastService.forUser(user.sub, query.today)
  }
}
