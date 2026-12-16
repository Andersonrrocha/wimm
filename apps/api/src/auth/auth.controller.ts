import { BadRequestException, Body, Controller, ForbiddenException, Get, Post } from '@nestjs/common'
import type { RegistrationInfoResponse, RegistrationMode } from '@wimm/shared'
import { resolveRegistrationMode } from '../access/access'
import { ConfigService } from '@nestjs/config'
import { Throttle } from '@nestjs/throttler'
import { Public } from '../common/decorators/public.decorator'
import { AuthService } from './auth.service'
import { LoginDto } from './dto/login.dto'
import { RefreshTokenDto } from './dto/refresh-token.dto'
import { RegisterDto } from './dto/register.dto'

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  // Tight cap: registration is rare and a brute-force target.
  @Public()
  @Throttle({ default: { ttl: 3_600_000, limit: 5 } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    const mode = this.registrationMode()
    if (mode === 'closed') {
      throw new ForbiddenException('REGISTRATION_DISABLED')
    }
    if (mode === 'invite' && !dto.inviteCode) {
      throw new BadRequestException('INVITE_REQUIRED')
    }
    return this.authService.register(dto, { requireInvite: mode === 'invite' })
  }

  /** Lets the register screen show the invite field only where it is needed. */
  @Public()
  @Get('registration')
  registration(): RegistrationInfoResponse {
    return { mode: this.registrationMode() }
  }

  private registrationMode(): RegistrationMode {
    return resolveRegistrationMode({
      REGISTRATION_MODE: this.config.get<string>('REGISTRATION_MODE'),
      ALLOW_REGISTRATION: this.config.get<string>('ALLOW_REGISTRATION'),
    })
  }

  // Anti brute-force: 10 attempts per 15 min per IP, then 429.
  @Public()
  @Throttle({ default: { ttl: 900_000, limit: 10 } })
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto)
  }

  // Refresh runs hot from desktop clients — keep generous but bounded.
  @Public()
  @Throttle({ default: { ttl: 3_600_000, limit: 60 } })
  @Post('refresh')
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto)
  }
}
