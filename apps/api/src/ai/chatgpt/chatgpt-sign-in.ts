import { AiCategorizationMode } from '@wimm/shared'
import type { PrismaService } from '../../prisma/prisma.service'
import type {
  ChatGptConnectionStatus,
  ChatGptConnectionStore,
} from './chatgpt-connection.store'
import type { DiagnosticsRecorder } from './chatgpt-diagnostics'
import type { OidcConfig } from './chatgpt-oidc'
import type { exchangeCode } from './chatgpt-token-exchange'

/** What the browser's return to the loopback listener leaves to finish with. */
export interface ChatGptSignInCallback {
  config: OidcConfig
  clientId: string
  code: string
  verifier: string
  redirectUri: string
  nonce: string
}

export interface ChatGptSignInDeps {
  store: Pick<ChatGptConnectionStore, 'save' | 'clearTokens' | 'status'>
  prisma: Pick<PrismaService, 'user'>
  exchange: typeof exchangeCode
  fetchImpl: typeof fetch
  diagnostics?: DiagnosticsRecorder
}

/**
 * The half of ChatGPT sign-in that follows the browser's return: exchange
 * the code, verify the identity, store the tokens encrypted, and turn AI on
 * for a user who had it off. Shared by the local connect flow, which runs
 * the loopback listener itself, and by the hosted relay, where the desktop
 * ran it and hands over the code.
 */
export class ChatGptSignIn {
  constructor(private readonly deps: ChatGptSignInDeps) {}

  async complete(
    userId: string,
    callback: ChatGptSignInCallback,
  ): Promise<ChatGptConnectionStatus> {
    const note = this.deps.diagnostics
    const { accountLabel, ...credentials } = await this.deps.exchange({
      ...callback,
      fetchImpl: this.deps.fetchImpl,
    })
    note?.record(
      'exchange',
      credentials.sharing ? 'ok' : 'error',
      credentials.sharing
        ? 'Tokens received and identity verified; plan usage granted'
        : 'Tokens received and identity verified, but plan usage was NOT granted',
      {
        scopes: credentials.scopes,
        expiresInSeconds: Math.round(
          (credentials.expiresAt.getTime() - Date.now()) / 1000,
        ),
        refreshable: credentials.refreshToken !== null,
        accountLabelPresent: accountLabel !== null,
      },
    )
    await this.deps.store.save(userId, callback.clientId, credentials, accountLabel)
    await this.grantConsent(userId)
    note?.record('connect', 'ok', 'Connection saved')
    return this.deps.store.status(userId)
  }

  /**
   * Drops every stored secret and returns the resulting status.
   *
   * `clientId` and the account label survive on purpose (see
   * `ChatGptConnectionStore.clearTokens`): the client ID is the `id_token`
   * audience and re-registering would invalidate every stored identity, and
   * the label lets the UI offer to reconnect the account the user had.
   */
  async disconnect(userId: string): Promise<ChatGptConnectionStatus> {
    await this.deps.store.clearTokens(userId)
    await this.releaseConsent(userId)
    return this.deps.store.status(userId)
  }

  /**
   * Connecting is the consent: a user with AI off moves to their own
   * credentials. A user who already chose a mode keeps it.
   */
  private async grantConsent(userId: string): Promise<void> {
    await this.deps.prisma.user.updateMany({
      where: { id: userId, aiCategorizationMode: AiCategorizationMode.OFF },
      data: { aiCategorizationMode: AiCategorizationMode.BYOK },
    })
  }

  /**
   * Gives back only the consent `grantConsent` took.
   *
   * Symmetric with it, and both conditions are load-bearing:
   *
   * - `aiCategorizationMode: BYOK` -- `grantConsent` is careful to touch only
   *   a mode of `OFF`, on the grounds that anything else is the user's own
   *   choice. Without the same condition here, disconnecting forced `OFF`
   *   over a deliberately chosen `SERVER`, and did so even when no ChatGPT
   *   connection had ever existed.
   *   `SERVER` is user-settable through `PATCH /users/me`, and by schema
   *   design has a null `aiApiKeyEncrypted`, so the other guard never fired.
   * - `aiApiKeyEncrypted: null` -- a user may hold an Anthropic key *and* a
   *   ChatGPT connection. Disconnecting one must not switch AI off while the
   *   other credential is still there.
   */
  private async releaseConsent(userId: string): Promise<void> {
    await this.deps.prisma.user.updateMany({
      where: {
        id: userId,
        aiCategorizationMode: AiCategorizationMode.BYOK,
        aiApiKeyEncrypted: null,
      },
      data: { aiCategorizationMode: AiCategorizationMode.OFF },
    })
  }
}
