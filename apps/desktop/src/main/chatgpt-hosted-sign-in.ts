import { createAuthorizeRequest } from '@wimm/api/dist/ai/local-only/chatgpt-authorize'
import {
  ChatGptSignInDeniedError,
  ChatGptSignInTimedOutError,
  startCallbackListener,
} from '@wimm/api/dist/ai/local-only/chatgpt-callback-listener'
import { discoverOidcConfig } from '@wimm/api/dist/ai/chatgpt/chatgpt-oidc'
import type { ChatGptHostedSignInResult } from '../shared/chatgpt-sign-in-protocol'
import { openChatGptAuthorizeUrl } from './chatgpt-browser'

const APP_NAME = 'WIMM'
const DISCOVERY_TIMEOUT_MS = 30_000

export interface HostedSignInDeps {
  discover: typeof discoverOidcConfig
  startListener: typeof startCallbackListener
  createRequest: typeof createAuthorizeRequest
  openBrowser: (url: string) => Promise<void>
}

const DEFAULT_DEPS: HostedSignInDeps = {
  discover: discoverOidcConfig,
  startListener: startCallbackListener,
  createRequest: createAuthorizeRequest,
  openBrowser: openChatGptAuthorizeUrl,
}

let running = false

/**
 * The browser half of ChatGPT sign-in for the hosted (login) package: the
 * same loopback listener and authorize request the local package uses, run
 * here in main because the server cannot open a browser or receive a
 * redirect on the user's computer. The code is NOT exchanged here: the
 * renderer relays it to the server, which exchanges it and keeps the tokens.
 *
 * One sign-in at a time. Failures come back as a reason, never as an error
 * text, so nothing from the callback crosses IPC by accident.
 */
export async function runHostedChatGptSignIn(
  existingClientId: unknown,
  deps: HostedSignInDeps = DEFAULT_DEPS,
): Promise<ChatGptHostedSignInResult> {
  if (running) return { ok: false, reason: 'busy' }
  running = true
  try {
    const config = await deps.discover((input, init) =>
      fetch(input, { ...init, signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS) }),
    )
    const listener = await deps.startListener()
    try {
      const request = deps.createRequest({
        config,
        redirectUri: listener.redirectUri,
        appName: APP_NAME,
        existingClientId:
          typeof existingClientId === 'string' && existingClientId.trim() !== ''
            ? existingClientId
            : undefined,
      })
      const pending = listener.awaitCallback(request.state)
      await deps.openBrowser(request.url)
      const { code, clientId } = await pending
      return {
        ok: true,
        relay: {
          code,
          clientId,
          verifier: request.verifier,
          redirectUri: listener.redirectUri,
          nonce: request.nonce,
        },
      }
    } finally {
      listener.close()
    }
  } catch (error) {
    if (error instanceof ChatGptSignInDeniedError) return { ok: false, reason: 'denied' }
    if (error instanceof ChatGptSignInTimedOutError) return { ok: false, reason: 'timeout' }
    return { ok: false, reason: 'failed' }
  } finally {
    running = false
  }
}
