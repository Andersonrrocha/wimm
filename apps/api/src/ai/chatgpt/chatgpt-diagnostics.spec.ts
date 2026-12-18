import { randomBytes } from 'crypto'
import {
  ChatGptDiagnostics,
  describeJwt,
  summarizeValue,
} from './chatgpt-diagnostics'

const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/** A JWT-shaped string with a random signature, so a leak is unmistakable. */
function jwt(header: unknown, payload: unknown): string {
  return `${b64(header)}.${b64(payload)}.${randomBytes(24).toString('base64url')}`
}

const silent = () => ({ log: jest.fn(), warn: jest.fn() })

const SUBJECT = `user-${randomBytes(6).toString('hex')}`
const EMAIL = `someone-${randomBytes(4).toString('hex')}@example.com`
const REFRESH = `rt-${randomBytes(16).toString('hex')}`
const ID_TOKEN = jwt(
  { alg: 'RS256', kid: 'key-1' },
  {
    iss: 'https://auth.openai.com',
    aud: ['client-abc'],
    sub: SUBJECT,
    email: EMAIL,
    nonce: 'n-123',
    iat: 1_000,
    exp: 4_600,
  },
)
const ACCESS_TOKEN = jwt(
  { alg: 'RS256', kid: 'key-1' },
  { scp: ['openid', 'chatgpt.tokens.use.direct'], iat: 1_000, exp: 1_000 + 864_000 },
)

const TOKEN_RESPONSE = {
  access_token: ACCESS_TOKEN,
  refresh_token: REFRESH,
  id_token: ID_TOKEN,
  token_type: 'Bearer',
  expires_in: 864_000,
  scope: 'openid profile email offline_access chatgpt.tokens.use.direct',
}

/** Credential-shaped keys the controller spec forbids anywhere in a body. */
const SECRET_KEYS = [
  'accessToken',
  'refreshToken',
  'idToken',
  'access_token',
  'refresh_token',
  'id_token',
]

function keysOf(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => keysOf(item, into))
  else if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      into.push(key)
      keysOf(nested, into)
    }
  }
  return into
}

describe('summarizeValue', () => {
  it('drops every token value from a token response and keeps what diagnoses it', () => {
    const summary = summarizeValue(TOKEN_RESPONSE, 0) as Record<string, any>
    const text = JSON.stringify(summary)
    for (const secret of [ACCESS_TOKEN, REFRESH, ID_TOKEN, SUBJECT, EMAIL]) {
      expect(text).not.toContain(secret)
    }
    // No key is named after a credential, so the controller spec's check holds.
    for (const key of keysOf(summary)) expect(SECRET_KEYS).not.toContain(key)

    expect(summary.redacted).toEqual(['access_token', 'refresh_token', 'id_token'])
    expect(summary.expires_in).toBe(864_000)
    expect(summary.scope).toContain('chatgpt.tokens.use.direct')
    expect(summary.identityTokenShape).toMatchObject({
      alg: 'RS256',
      kidPresent: true,
      noncePresent: true,
      lifetimeSeconds: 3_600,
      iss: 'https://auth.openai.com',
      aud: ['client-abc'],
    })
    expect(summary.identityTokenShape.claimNames).toEqual(
      ['aud', 'email', 'exp', 'iat', 'iss', 'nonce', 'sub'],
    )
    expect(summary.accessTokenShape.scope).toEqual([
      'openid',
      'chatgpt.tokens.use.direct',
    ])
  })

  it('keeps an API error code and its message, which is what a refused call is diagnosed by', () => {
    const summary = summarizeValue(
      {
        error: {
          code: 'subscription_sharing_usage_limit_exceeded',
          type: 'invalid_request_error',
          message: 'Limit reached',
        },
      },
      0,
    )
    expect(summary).toEqual({
      error: {
        code: 'subscription_sharing_usage_limit_exceeded',
        type: 'invalid_request_error',
        message: 'Limit reached',
      },
    })
  })

  it('scrubs a JWT or an e-mail address embedded in free text, and cuts long strings', () => {
    const summary = summarizeValue(
      { message: `bad token ${ACCESS_TOKEN} for ${EMAIL}`, long: 'x'.repeat(500) },
      0,
    ) as Record<string, string>
    expect(summary.message).not.toContain(ACCESS_TOKEN)
    expect(summary.message).not.toContain(EMAIL)
    expect(summary.message).toContain('[jwt]')
    expect(summary.long.length).toBeLessThan(200)
  })

  it('reduces a JWKS to the shape of its keys', () => {
    const summary = summarizeValue(
      { keys: [{ kty: 'RSA', alg: 'RS256', use: 'sig', kid: 'k1', n: 'a'.repeat(342), e: 'AQAB' }] },
      0,
    )
    expect(summary).toEqual({
      keys: [{ kty: 'RSA', alg: 'RS256', use: 'sig', kid: 'k1', redacted: ['n', 'e'] }],
    })
  })

  it('bounds arrays', () => {
    const many = Array.from({ length: 45 }, (_, n) => n)
    expect(summarizeValue(many, 0)).toEqual([...many.slice(0, 40), '[+5 more]'])
  })
})

describe('describeJwt', () => {
  it('says so when a token cannot be decoded, rather than throwing', () => {
    expect(describeJwt('not-a-jwt')).toEqual({ decodable: false })
  })

  it('reports a missing nonce', () => {
    const shape = describeJwt(jwt({ alg: 'RS256' }, { sub: 'x', exp: 2, iat: 1 }))
    expect(shape).toMatchObject({ noncePresent: false, kidPresent: false })
  })
})

describe('ChatGptDiagnostics', () => {
  it('keeps the newest events up to its capacity, oldest first', () => {
    const diagnostics = new ChatGptDiagnostics(silent(), 3)
    for (const n of [1, 2, 3, 4, 5]) diagnostics.record('step', 'info', `event ${n}`)
    expect(diagnostics.list().map((event) => event.summary)).toEqual([
      'event 3',
      'event 4',
      'event 5',
    ])
    diagnostics.clear()
    expect(diagnostics.list()).toEqual([])
  })

  it('logs errors as warnings and everything else as plain lines', () => {
    const logger = silent()
    const diagnostics = new ChatGptDiagnostics(logger)
    diagnostics.record('a', 'ok', 'fine')
    diagnostics.record('b', 'error', 'broken')
    expect(logger.log).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  describe('wrapFetch', () => {
    it('records endpoint (no query), status and a body summary, and leaves the response readable', async () => {
      const logger = silent()
      const diagnostics = new ChatGptDiagnostics(logger)
      const fetchImpl = diagnostics.wrapFetch(async () =>
        new Response(JSON.stringify(TOKEN_RESPONSE), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      const response = await fetchImpl('https://auth.openai.com/oauth/token?secret=1', {
        method: 'POST',
        body: `refresh_token=${REFRESH}`,
      })
      // The caller still gets the whole body.
      expect(await response.json()).toEqual(TOKEN_RESPONSE)

      const [event] = diagnostics.list()
      expect(event).toMatchObject({
        step: 'http',
        outcome: 'ok',
        summary: 'POST auth.openai.com/oauth/token -> 200',
      })
      expect(event.detail).toMatchObject({
        endpoint: 'auth.openai.com/oauth/token',
        status: 200,
      })
      const everything = JSON.stringify([
        diagnostics.list(),
        logger.log.mock.calls,
        logger.warn.mock.calls,
      ])
      for (const secret of [ACCESS_TOKEN, REFRESH, ID_TOKEN, SUBJECT, EMAIL, 'secret=1']) {
        expect(everything).not.toContain(secret)
      }
    })

    it('records an error status as an error', async () => {
      const diagnostics = new ChatGptDiagnostics(silent())
      const fetchImpl = diagnostics.wrapFetch(async () =>
        new Response(JSON.stringify({ error: { code: 'model_not_found' } }), {
          status: 404,
        }),
      )
      await fetchImpl('https://api.openai.com/v1/responses', { method: 'POST' })
      const [event] = diagnostics.list()
      expect(event.outcome).toBe('error')
      expect(JSON.stringify(event.detail)).toContain('model_not_found')
    })

    it('records a call that never completed, and rethrows it unchanged', async () => {
      const diagnostics = new ChatGptDiagnostics(silent())
      const failure = new TypeError('fetch failed')
      const fetchImpl = diagnostics.wrapFetch(async () => {
        throw failure
      })
      await expect(fetchImpl('https://api.openai.com/v1/responses')).rejects.toBe(failure)
      expect(diagnostics.list()[0]).toMatchObject({ step: 'http', outcome: 'error' })
    })

    it('summarizes the plan model catalog by its size only', async () => {
      const diagnostics = new ChatGptDiagnostics(silent())
      const fetchImpl = diagnostics.wrapFetch(async () =>
        new Response(
          JSON.stringify({
            models: [
              { slug: 'gpt-6-luna', base_instructions: 'long text' },
              { slug: 'gpt-6.3-astra', base_instructions: 'long text' },
            ],
          }),
          { status: 200 },
        ),
      )
      await fetchImpl('https://api.openai.com/v1/models')
      expect(diagnostics.list()[0].detail?.body).toEqual({ modelCount: 2 })
    })

    it('never records the per-user identifiers a response echoes back', async () => {
      const diagnostics = new ChatGptDiagnostics(silent())
      const fetchImpl = diagnostics.wrapFetch(async () =>
        new Response(
          JSON.stringify({
            model: 'gpt-6-luna',
            safety_identifier: 'user-SECRETID',
            prompt_cache_key: 'cache-SECRETKEY',
            user: 'someone',
          }),
          { status: 200 },
        ),
      )
      await fetchImpl('https://api.openai.com/v1/responses')
      const recorded = JSON.stringify(diagnostics.list()[0].detail)
      expect(recorded).toContain('gpt-6-luna')
      expect(recorded).not.toContain('SECRETID')
      expect(recorded).not.toContain('SECRETKEY')
      expect(recorded).not.toContain('someone')
    })

    it('summarizes a body that is not JSON by its size only', async () => {
      const diagnostics = new ChatGptDiagnostics(silent())
      const fetchImpl = diagnostics.wrapFetch(async () =>
        new Response('<html>gateway</html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        }),
      )
      await fetchImpl('https://api.openai.com/v1/responses')
      expect(diagnostics.list()[0].detail?.body).toEqual({
        contentType: 'text/html',
        length: 20,
      })
    })
  })

  it('summarizes a streamed answer by its events, final object and in-stream failure', async () => {
    const diagnostics = new ChatGptDiagnostics(silent())
    const body =
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'abc' })}\n\n` +
      `data: ${JSON.stringify({ type: 'response.failed', response: { model: 'm', error: { code: 'subscription_sharing_usage_limit_exceeded' } } })}\n\n`
    const fetchImpl = diagnostics.wrapFetch(async () =>
      new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    )
    const response = await fetchImpl('https://api.openai.com/v1/responses', { method: 'POST' })
    expect(await response.text()).toBe(body)
    expect(diagnostics.list()[0].detail?.body).toMatchObject({
      stream: true,
      eventTypes: ['response.output_text.delta', 'response.failed'],
      failureCode: 'subscription_sharing_usage_limit_exceeded',
      deltaLength: 3,
    })
  })
})
