import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  Logger,
  Post,
} from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import type { JwtPayload } from '../../auth/strategies/jwt.strategy'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import {
  type ChatGptConnectionStatus,
  ChatGptConnectionStore,
} from '../chatgpt/chatgpt-connection.store'
import { ChatGptDiagnostics } from '../chatgpt/chatgpt-diagnostics'
import {
  type ChatGptConnectionTest,
  ChatGptOAuthProvider,
} from '../chatgpt/chatgpt-oauth-provider'
import { discoverOidcConfig } from '../chatgpt/chatgpt-oidc'
import { ChatGptSignIn } from '../chatgpt/chatgpt-sign-in'
import { ChatGptPlanAccess } from './chatgpt-plan-access'
import { ChatGptRelayDto } from './dto/chatgpt-relay.dto'

const DISCOVERY_TIMEOUT_MS = 30_000

/**
 * ChatGPT plan usage on the owner's server, for users he granted
 * `CHATGPT_PLAN`. The desktop runs the browser sign-in on the user's own
 * computer (loopback listener, PKCE) and relays the result here; the server
 * finishes it and from then on refreshes the tokens and categorizes.
 *
 * Every route but `disconnect` needs the flag. `disconnect` never does: a
 * user whose flag was revoked must still be able to delete their tokens.
 *
 * There is no `diagnostics` route here, unlike the local controller: the
 * diagnostic trail is one ring for the whole process, and on a server it
 * would mix several users' events. It still goes to the server log.
 */
@Controller('ai/chatgpt')
export class HostedChatGptController {
  private readonly logger = new Logger(HostedChatGptController.name)

  constructor(
    private readonly access: ChatGptPlanAccess,
    private readonly store: ChatGptConnectionStore,
    private readonly signIn: ChatGptSignIn,
    private readonly provider: ChatGptOAuthProvider,
    private readonly diagnostics: ChatGptDiagnostics,
  ) {}

  @Get('status')
  async status(@CurrentUser() user: JwtPayload): Promise<ChatGptConnectionStatus> {
    await this.access.assertEnabled(user.sub)
    return this.store.status(user.sub)
  }

  /**
   * The OAuth client already registered for this user, if any, so the
   * desktop's sign-in reuses it: the client ID is the identity token's
   * audience, and registering a new one on every sign-in is not needed.
   */
  @Get('client')
  async client(@CurrentUser() user: JwtPayload): Promise<{ clientId: string | null }> {
    await this.access.assertEnabled(user.sub)
    return { clientId: await this.store.loadClientId(user.sub) }
  }

  @Post('relay')
  @Throttle({ default: { ttl: 900_000, limit: 10 } })
  async relay(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChatGptRelayDto,
  ): Promise<ChatGptConnectionStatus> {
    await this.access.assertEnabled(user.sub)
    try {
      const config = await discoverOidcConfig(
        this.diagnostics.wrapFetch((input, init) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS) }),
        ),
      )
      return await this.signIn.complete(user.sub, {
        config,
        clientId: dto.clientId,
        code: dto.code,
        verifier: dto.verifier,
        redirectUri: dto.redirectUri,
        nonce: dto.nonce,
      })
    } catch (error) {
      this.logger.warn(
        `ChatGPT sign-in relay failed: ${error instanceof Error ? error.message : typeof error}`,
      )
      throw new BadGatewayException(
        'ChatGPT sign-in could not be completed, so nothing was connected.',
      )
    }
  }

  @Post('disconnect')
  disconnect(@CurrentUser() user: JwtPayload): Promise<ChatGptConnectionStatus> {
    return this.signIn.disconnect(user.sub)
  }

  @Post('test')
  async test(@CurrentUser() user: JwtPayload): Promise<ChatGptConnectionTest> {
    await this.access.assertEnabled(user.sub)
    return this.provider.testConnection(user.sub)
  }
}
