import { createAuthorizeRequest } from '@wimm/api/dist/ai/local-only/chatgpt-authorize'
import { startCallbackListener } from '@wimm/api/dist/ai/local-only/chatgpt-callback-listener'
import { runHostedChatGptSignIn, type HostedSignInDeps } from './chatgpt-hosted-sign-in'

const ISSUER = 'https://auth.openai.com'
const CONFIG = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/oauth/authorize`,
  token_endpoint: `${ISSUER}/oauth/token`,
  jwks_uri: `${ISSUER}/.well-known/jwks.json`,
  revocation_endpoint: `${ISSUER}/oauth/revoke`,
}

/**
 * The real loopback listener and authorize request; only discovery and the
 * system browser are doubles. `browser` plays the user's browser: it reads
 * the authorize URL main produced and calls the loopback redirect back.
 */
function deps(
  browser: (authorizeUrl: URL) => Promise<void>,
  timeoutMs = 5_000,
): HostedSignInDeps & { opened: URL[] } {
  const opened: URL[] = []
  return {
    opened,
    discover: async () => CONFIG,
    startListener: () => startCallbackListener({ timeoutMs }),
    createRequest: createAuthorizeRequest,
    openBrowser: async (url) => {
      const parsed = new URL(url)
      opened.push(parsed)
      // Not awaited: the browser returns after main started waiting.
      void browser(parsed)
    },
  }
}

const callBack = (authorize: URL, query: Record<string, string>) => {
  const redirect = new URL(authorize.searchParams.get('redirect_uri')!)
  for (const [key, value] of Object.entries(query)) redirect.searchParams.set(key, value)
  return fetch(redirect).then(() => undefined)
}

describe('runHostedChatGptSignIn', () => {
  it('hands back what the server needs, without exchanging the code here', async () => {
    const d = deps((authorize) =>
      callBack(authorize, {
        code: 'the-code',
        state: authorize.searchParams.get('state')!,
        client_id: 'client-abc',
      }),
    )
    const result = await runHostedChatGptSignIn('client-abc', d)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const authorize = d.opened[0]!
    expect(result.relay).toEqual({
      code: 'the-code',
      clientId: 'client-abc',
      verifier: expect.stringMatching(/^[A-Za-z0-9._~-]{43,128}$/),
      redirectUri: authorize.searchParams.get('redirect_uri'),
      nonce: authorize.searchParams.get('nonce'),
    })
    expect(result.relay.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
    // The stored client is reused, so no new registration is asked for.
    expect(authorize.searchParams.get('client_id')).toBe('client-abc')
  })

  it('reports a declined sign-in as denied', async () => {
    const d = deps((authorize) =>
      callBack(authorize, {
        error: 'access_denied',
        state: authorize.searchParams.get('state')!,
      }),
    )
    await expect(runHostedChatGptSignIn(null, d)).resolves.toEqual({
      ok: false,
      reason: 'denied',
    })
  })

  it('reports a browser that never came back as a timeout', async () => {
    const d = deps(async () => undefined, 50)
    await expect(runHostedChatGptSignIn(null, d)).resolves.toEqual({
      ok: false,
      reason: 'timeout',
    })
  })

  it('reports any other failure without its text', async () => {
    const d = deps(async () => undefined)
    d.discover = async () => {
      throw new Error('secret-looking detail')
    }
    await expect(runHostedChatGptSignIn(null, d)).resolves.toEqual({
      ok: false,
      reason: 'failed',
    })
  })

  it('runs one sign-in at a time', async () => {
    let finish: () => void = () => undefined
    const d = deps(
      (authorize) =>
        new Promise<void>((resolve) => {
          finish = () => {
            void callBack(authorize, {
              code: 'c',
              state: authorize.searchParams.get('state')!,
              client_id: 'client-abc',
            }).then(resolve)
          }
        }),
    )
    const first = runHostedChatGptSignIn(null, d)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(runHostedChatGptSignIn(null, d)).resolves.toEqual({
      ok: false,
      reason: 'busy',
    })
    finish()
    await expect(first).resolves.toMatchObject({ ok: true })
  })
})
