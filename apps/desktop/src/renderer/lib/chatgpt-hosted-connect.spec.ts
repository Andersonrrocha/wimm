import type { ChatGptHostedSignInResult } from '../../shared/chatgpt-sign-in-protocol'
import { connectThroughServer } from './chatgpt-hosted-connect'
import { describeChatGptState, readChatGptFailure } from './chatgpt-connection-state'

const RELAY = {
  code: 'c',
  clientId: 'client-1',
  verifier: 'v'.repeat(43),
  redirectUri: 'http://127.0.0.1:1455/auth/callback',
  nonce: 'n',
}

function harness(result: ChatGptHostedSignInResult, storedClientId: string | null = 'client-1') {
  const api = {
    get: jest.fn(async () => ({ data: { clientId: storedClientId } })) as never as <T>(
      url: string,
    ) => Promise<{ data: T }>,
    post: jest.fn(async () => ({})),
  }
  const signIn = { start: jest.fn(async () => result) }
  return { api, signIn }
}

const failureOf = async (promise: Promise<void>) => {
  try {
    await promise
  } catch (error) {
    return readChatGptFailure(error)
  }
  throw new Error('expected a failure')
}

describe('connectThroughServer', () => {
  it('signs in with the stored client and relays the result to the server', async () => {
    const { api, signIn } = harness({ ok: true, relay: RELAY })
    await connectThroughServer(api, signIn)
    expect(signIn.start).toHaveBeenCalledWith('client-1')
    expect(api.post).toHaveBeenCalledWith('/ai/chatgpt/relay', RELAY)
  })

  it('starts a fresh registration when the server holds no client', async () => {
    const { api, signIn } = harness({ ok: true, relay: RELAY }, null)
    await connectThroughServer(api, signIn)
    expect(signIn.start).toHaveBeenCalledWith(null)
  })

  it('reads a declined sign-in as declined and relays nothing', async () => {
    const { api, signIn } = harness({ ok: false, reason: 'denied' })
    const failure = await failureOf(connectThroughServer(api, signIn))
    expect(failure.declined).toBe(true)
    expect(api.post).not.toHaveBeenCalled()
  })

  it('reads a timeout the way the local package does', async () => {
    const { api, signIn } = harness({ ok: false, reason: 'timeout' })
    const failure = await failureOf(connectThroughServer(api, signIn))
    const described = describeChatGptState({
      connected: false,
      sharing: false,
      online: true,
      mode: 'BYOK',
      hasAnthropicKey: false,
      byokSource: null,
      ...failure,
    })
    expect(described.messageKey).toBe('ai.chatgpt.timedOut')
  })

  it('fails plainly without the bridge', async () => {
    const { api } = harness({ ok: true, relay: RELAY })
    await expect(connectThroughServer(api, undefined)).rejects.toThrow(/not available/)
    expect(api.post).not.toHaveBeenCalled()
  })
})
