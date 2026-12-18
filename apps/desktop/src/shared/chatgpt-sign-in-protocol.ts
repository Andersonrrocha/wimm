/**
 * The hosted package's ChatGPT sign-in, between main and renderer. Main runs
 * the browser sign-in on this computer (loopback listener, PKCE) and hands
 * back what the server needs to finish it; the renderer relays that to
 * `POST /ai/chatgpt/relay` with the user's own session.
 */
export interface ChatGptRelayPayload {
  code: string
  clientId: string
  verifier: string
  redirectUri: string
  nonce: string
}

export type ChatGptHostedSignInResult =
  | { ok: true; relay: ChatGptRelayPayload }
  | { ok: false; reason: 'denied' | 'timeout' | 'busy' | 'failed' }
