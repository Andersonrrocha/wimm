import type { Provider } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PrismaService } from '../../prisma/prisma.service'
import { ChatGptConnectionStore } from './chatgpt-connection.store'
import { ChatGptDiagnostics } from './chatgpt-diagnostics'
import { ChatGptOAuthProvider } from './chatgpt-oauth-provider'
import { discoverOidcConfig } from './chatgpt-oidc'
import { ChatGptRefreshService } from './chatgpt-refresh.service'
import { ChatGptSignIn } from './chatgpt-sign-in'
import { exchangeCode, verifyIdentity } from './chatgpt-token-exchange'

/**
 * The ChatGPT plan pieces both compositions need: the encrypted token store,
 * token refresh, the provider, the sign-in completion and the diagnostic
 * trail. Each module adds its own sign-in start (a loopback listener locally,
 * a relay from the desktop when hosted) and its own routes.
 */
export const CHATGPT_CORE_PROVIDERS: Provider[] = [
  { provide: ChatGptDiagnostics, useFactory: () => new ChatGptDiagnostics() },
  {
    provide: ChatGptConnectionStore,
    useFactory: (prisma: PrismaService, config: ConfigService) =>
      new ChatGptConnectionStore(
        prisma,
        config.getOrThrow<string>('AI_KEY_ENCRYPTION_SECRET'),
      ),
    inject: [PrismaService, ConfigService],
  },
  {
    provide: ChatGptRefreshService,
    useFactory: (store: ChatGptConnectionStore, diagnostics: ChatGptDiagnostics) =>
      new ChatGptRefreshService({
        store,
        discover: discoverOidcConfig,
        fetchImpl: diagnostics.wrapFetch((input, init) => fetch(input, init)),
        verifyIdentity,
      }),
    inject: [ChatGptConnectionStore, ChatGptDiagnostics],
  },
  {
    provide: ChatGptOAuthProvider,
    useFactory: (
      refresh: ChatGptRefreshService,
      store: ChatGptConnectionStore,
      diagnostics: ChatGptDiagnostics,
    ) =>
      new ChatGptOAuthProvider({
        refresh,
        store,
        fetchImpl: diagnostics.wrapFetch((input, init) => fetch(input, init)),
        diagnostics,
      }),
    inject: [ChatGptRefreshService, ChatGptConnectionStore, ChatGptDiagnostics],
  },
  {
    provide: ChatGptSignIn,
    useFactory: (
      store: ChatGptConnectionStore,
      prisma: PrismaService,
      diagnostics: ChatGptDiagnostics,
    ) =>
      new ChatGptSignIn({
        store,
        prisma,
        exchange: exchangeCode,
        fetchImpl: diagnostics.wrapFetch((input, init) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(30_000) }),
        ),
        diagnostics,
      }),
    inject: [ChatGptConnectionStore, PrismaService, ChatGptDiagnostics],
  },
]
