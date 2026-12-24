import { Controller, Get, Query } from '@nestjs/common'
import type { JwtPayload } from '../auth/strategies/jwt.strategy'
import { CurrentUser } from '../common/decorators/current-user.decorator'
import { ForecastQueryDto } from './dto/forecast-query.dto'
import { SimulationQueryDto } from './dto/simulation-query.dto'
import { ForecastService } from './forecast.service'

@Controller('forecast')
export class ForecastController {
  constructor(private readonly forecastService: ForecastService) {}

  @Get()
  get(@CurrentUser() user: JwtPayload, @Query() query: ForecastQueryDto) {
    return this.forecastService.forUser(user.sub, query.today)
  }

  /** Tries a purchase out; nothing is recorded. */
  @Get('simulation')
  simulate(@CurrentUser() user: JwtPayload, @Query() query: SimulationQueryDto) {
    return this.forecastService.simulateForUser(user.sub, query)
  }
}
