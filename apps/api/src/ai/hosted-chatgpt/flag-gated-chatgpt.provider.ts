import type { AiProvider } from '../ai-provider.interface'
import type {
  AiCategorizeCandidate,
  AiCategorizeInput,
  AiCategorizeResult,
} from '../dto/categorize-batch.dto'
import type { ChatGptPlanAccess } from './chatgpt-plan-access'

/**
 * The ChatGPT provider as the hosted server registers it: a user without the
 * `CHATGPT_PLAN` flag has no ChatGPT credential as far as categorization is
 * concerned, even if tokens are still stored from before a revoke.
 */
export class FlagGatedChatGptProvider implements AiProvider {
  readonly id: string

  constructor(
    private readonly inner: AiProvider,
    private readonly access: Pick<ChatGptPlanAccess, 'isEnabled'>,
  ) {
    this.id = inner.id
  }

  async hasCredentialFor(userId: string): Promise<boolean> {
    if (!(await this.access.isEnabled(userId))) return false
    return this.inner.hasCredentialFor(userId)
  }

  async categorizeBatch(args: {
    userId: string
    transactions: AiCategorizeInput[]
    candidates: AiCategorizeCandidate[]
  }): Promise<AiCategorizeResult[]> {
    if (!(await this.access.isEnabled(args.userId))) return []
    return this.inner.categorizeBatch(args)
  }
}
