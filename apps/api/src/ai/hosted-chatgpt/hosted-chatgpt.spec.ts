import { BadGatewayException, ForbiddenException, Logger } from '@nestjs/common'
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import type { AiProvider } from '../ai-provider.interface'
import type { ChatGptConnectionStatus } from '../chatgpt/chatgpt-connection.store'
import { ChatGptDiagnostics } from '../chatgpt/chatgpt-diagnostics'
import { ChatGptRelayDto } from './dto/chatgpt-relay.dto'
import { FlagGatedChatGptProvider } from './flag-gated-chatgpt.provider'
import { HostedChatGptController } from './hosted-chatgpt.controller'

const USER = { sub: 'user-1' } as never
const STATUS = { connected: true, sharing: true } as ChatGptConnectionStatus

const RELAY = {
  code: 'auth-code',
  clientId: 'client-1',
  verifier: 'v'.repeat(43),
  redirectUri: 'http://127.0.0.1:1455/auth/callback',
  nonce: 'nonce-1',
}

const ISSUER = 'https://auth.openai.com'
const DISCOVERY = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/oauth/authorize`,
  token_endpoint: `${ISSUER}/oauth/token`,
  jwks_uri: `${ISSUER}/.well-known/jwks.json`,
  revocation_endpoint: `${ISSUER}/oauth/revoke`,
}

function access(enabled: boolean) {
  return {
    isEnabled: jest.fn(async () => enabled),
    assertEnabled: jest.fn(async () => {
      if (!enabled) throw new ForbiddenException('FEATURE_NOT_ENABLED')
    }),
  }
}

describe('FlagGatedChatGptProvider', () => {
  const inner = () => {
    const provider = {
      id: 'chatgpt-oauth',
      hasCredentialFor: jest.fn(async (_userId: string) => true),
      categorizeBatch: jest.fn(async (_args: unknown) => [
        { index: 0, categoryId: 'c', confidence: 0.9 },
      ]),
    }
    return provider as typeof provider & AiProvider
  }
  const args = { userId: 'user-1', transactions: [], candidates: [] }

  it('keeps the id the selector looks the ChatGPT provider up by', () => {
    expect(new FlagGatedChatGptProvider(inner(), access(true)).id).toBe('chatgpt-oauth')
  })

  it('has no credential and categorizes nothing without the flag, even with stored tokens', async () => {
    const wrapped = inner()
    const gated = new FlagGatedChatGptProvider(wrapped, access(false))
    await expect(gated.hasCredentialFor('user-1')).resolves.toBe(false)
    await expect(gated.categorizeBatch(args)).resolves.toEqual([])
    expect(wrapped.categorizeBatch).not.toHaveBeenCalled()
  })

  it('passes through with the flag', async () => {
    const wrapped = inner()
    const gated = new FlagGatedChatGptProvider(wrapped, access(true))
    await expect(gated.hasCredentialFor('user-1')).resolves.toBe(true)
    await expect(gated.categorizeBatch(args)).resolves.toHaveLength(1)
    expect(wrapped.categorizeBatch).toHaveBeenCalledWith(args)
  })
})

describe('ChatGptRelayDto', () => {
  const errorsFor = (patch: Partial<typeof RELAY>) =>
    validateSync(plainToInstance(ChatGptRelayDto, { ...RELAY, ...patch })).map(
      (error) => error.property,
    )

  it('accepts what the desktop loopback listener produces', () => {
    expect(errorsFor({})).toEqual([])
  })

  it.each([
    'https://127.0.0.1:1455/auth/callback',
    'http://localhost:1455/auth/callback',
    'http://evil.example/auth/callback',
    'http://127.0.0.1:1455/other',
    'http://127.0.0.1:1455/auth/callback/../../steal',
    'http://127.0.0.1.evil.example:1455/auth/callback',
  ])('refuses a redirect that is not the loopback callback: %s', (redirectUri) => {
    expect(errorsFor({ redirectUri })).toEqual(['redirectUri'])
  })

  it('refuses a verifier outside RFC 7636', () => {
    expect(errorsFor({ verifier: 'short' })).toEqual(['verifier'])
    expect(errorsFor({ verifier: `${'v'.repeat(42)} ` })).toEqual(['verifier'])
  })
})

describe('HostedChatGptController', () => {
  beforeAll(() => Logger.overrideLogger(false))
  afterEach(() => jest.restoreAllMocks())

  function build(enabled: boolean) {
    const store = {
      status: jest.fn(async () => STATUS),
      loadClientId: jest.fn(async () => 'client-1'),
    }
    const signIn = {
      complete: jest.fn(async () => STATUS),
      disconnect: jest.fn(async () => ({ ...STATUS, connected: false })),
    }
    const provider = { testConnection: jest.fn(async () => ({ ok: true })) }
    const controller = new HostedChatGptController(
      access(enabled) as never,
      store as never,
      signIn as never,
      provider as never,
      new ChatGptDiagnostics(),
    )
    return { controller, store, signIn, provider }
  }

  it('refuses every route but disconnect without the flag', async () => {
    const { controller, signIn, provider } = build(false)
    await expect(controller.status(USER)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(controller.client(USER)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(controller.relay(USER, RELAY)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(controller.test(USER)).rejects.toBeInstanceOf(ForbiddenException)
    expect(signIn.complete).not.toHaveBeenCalled()
    expect(provider.testConnection).not.toHaveBeenCalled()
  })

  it('lets a user whose flag was revoked still delete their tokens', async () => {
    const { controller, signIn } = build(false)
    await expect(controller.disconnect(USER)).resolves.toMatchObject({ connected: false })
    expect(signIn.disconnect).toHaveBeenCalledWith('user-1')
  })

  it('finishes the relayed sign-in for the caller, with the discovered issuer', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify(DISCOVERY), { status: 200 }))
    const { controller, signIn } = build(true)
    await expect(controller.relay(USER, RELAY)).resolves.toBe(STATUS)
    expect(signIn.complete).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        ...RELAY,
        config: expect.objectContaining({ token_endpoint: DISCOVERY.token_endpoint }),
      }),
    )
  })

  it('answers a failed exchange with a plain 502 and connects nothing', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify(DISCOVERY), { status: 200 }))
    const { controller, signIn } = build(true)
    signIn.complete.mockRejectedValueOnce(new Error('ChatGPT identity nonce did not match the request.'))
    await expect(controller.relay(USER, RELAY)).rejects.toBeInstanceOf(BadGatewayException)
  })

  it('returns the stored OAuth client so the desktop reuses it', async () => {
    const { controller } = build(true)
    await expect(controller.client(USER)).resolves.toEqual({ clientId: 'client-1' })
  })
})
