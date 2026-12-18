import { Module, type OnModuleInit } from '@nestjs/common'
import { AiModule } from '../ai.module'
import { AiProviderRegistry } from '../ai-provider.registry'
import { CHATGPT_CORE_PROVIDERS } from '../chatgpt/chatgpt-core.providers'
import { ChatGptOAuthProvider } from '../chatgpt/chatgpt-oauth-provider'
import { ChatGptPlanAccess } from './chatgpt-plan-access'
import { FlagGatedChatGptProvider } from './flag-gated-chatgpt.provider'
import { HostedChatGptController } from './hosted-chatgpt.controller'

/**
 * ChatGPT plan usage in the hosted composition (`app.module.ts`), gated per
 * user by the `CHATGPT_PLAN` flag. It reuses `ai/chatgpt/` and never reaches
 * `ai/local-only/`: the server opens no browser and binds no loopback port;
 * the desktop does both and relays the result (see the controller).
 *
 * Never imported together with `LocalOnlyAiModule`: both register the
 * provider id `chatgpt-oauth`, and the registry refuses a duplicate.
 */
@Module({
  imports: [AiModule],
  controllers: [HostedChatGptController],
  providers: [...CHATGPT_CORE_PROVIDERS, ChatGptPlanAccess],
})
export class HostedChatGptModule implements OnModuleInit {
  constructor(
    private readonly registry: AiProviderRegistry,
    private readonly chatgpt: ChatGptOAuthProvider,
    private readonly access: ChatGptPlanAccess,
  ) {}

  onModuleInit(): void {
    this.registry.register(new FlagGatedChatGptProvider(this.chatgpt, this.access))
  }
}
