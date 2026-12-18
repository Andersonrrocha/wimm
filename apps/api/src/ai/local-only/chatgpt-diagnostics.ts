import { Logger } from '@nestjs/common'
import { looksLikeEventStream, parseResponseStream } from './chatgpt-stream'

/**
 * A secret-free trail of what the ChatGPT plan-usage flow did, for the first
 * live runs against OpenAI (release blocker 3).
 *
 * Every assumption the connect, refresh and categorize paths make about
 * OpenAI was pinned with fakes only. When one is wrong, those paths fail
 * closed -- often by returning no suggestions -- and nothing on screen says
 * which assumption broke. This class records each step, and the shape of each
 * HTTP response the flow received, so a single live attempt answers the open
 * questions: whether the id_token carries `nonce`, the JWKS shape, the scope
 * actually granted, the real `expires_in`, whether `gpt-5-mini` is accepted,
 * and the shape of `subscription_sharing_*` errors.
 *
 * **No credential is ever recorded.** Response bodies are summarized, never
 * stored: token fields are dropped and only their names are kept (under
 * `redacted`), JWTs are reduced to their header algorithm, claim *names* and
 * lifetime, e-mail addresses are dropped, and every other string is cut short.
 * Request bodies (authorization codes, PKCE verifiers, refresh tokens,
 * transaction descriptions) are never read at all. No key in a summary is
 * named after a credential, so the controller spec's recursive key check
 * covers this route too.
 *
 * **In memory, newest last, bounded.** This is a local-only module running in
 * the desktop's own process; a restart clears the trail. Each event is also
 * written to the Nest logger so a terminal or log file sees it live.
 */
export interface ChatGptDiagnosticEvent {
  at: string
  step: string
  outcome: 'ok' | 'error' | 'info'
  summary: string
  detail?: Record<string, unknown>
}

export type DiagnosticsRecorder = Pick<ChatGptDiagnostics, 'record'>

const DEFAULT_CAPACITY = 80
const MAX_STRING = 160
// Large enough to list every model an account offers.
const MAX_ARRAY_ITEMS = 40
const MAX_DEPTH = 5

/** Fields whose values are credentials or personal data: name kept, value dropped. */
const REDACTED_FIELDS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'client_secret',
  'registration_access_token',
  'email',
  // Per-user identifiers OpenAI echoes back on a response.
  'safety_identifier',
  'prompt_cache_key',
  'user',
  // JWK key material: public, but long and useless for diagnosis.
  'n',
  'e',
  'x',
  'y',
])

/** Fields whose *value* is a JWT worth describing (never storing). */
const JWT_FIELDS: Record<string, string> = {
  id_token: 'identityTokenShape',
  access_token: 'accessTokenShape',
}

// A JWT's header is base64url JSON, so it always starts with `eyJ` ('{"').
// Anchoring on that keeps dotted names such as `response.output_text.delta`
// from being taken for one.
const JWT_PATTERN = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/
const EMBEDDED_JWT = /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g
const EMAIL = /[^\s@"']+@[^\s@"']+\.[^\s@"']+/g

export class ChatGptDiagnostics {
  private readonly events: ChatGptDiagnosticEvent[] = []

  constructor(
    private readonly logger: Pick<Logger, 'log' | 'warn'> = new Logger(
      'ChatGptDiagnostics',
    ),
    private readonly capacity: number = DEFAULT_CAPACITY,
    private readonly now: () => Date = () => new Date(),
  ) {}

  record(
    step: string,
    outcome: ChatGptDiagnosticEvent['outcome'],
    summary: string,
    detail?: Record<string, unknown>,
  ): void {
    const event: ChatGptDiagnosticEvent = {
      at: this.now().toISOString(),
      step,
      outcome,
      summary: scrubText(summary, 300),
      ...(detail === undefined
        ? {}
        : { detail: summarizeValue(detail, 0) as Record<string, unknown> }),
    }
    this.events.push(event)
    while (this.events.length > this.capacity) this.events.shift()
    const line = `[${step}] ${outcome}: ${event.summary}${
      event.detail === undefined ? '' : ` ${JSON.stringify(event.detail)}`
    }`
    if (outcome === 'error') this.logger.warn(line)
    else this.logger.log(line)
  }

  list(): ChatGptDiagnosticEvent[] {
    return this.events.map((event) => ({ ...event }))
  }

  clear(): void {
    this.events.length = 0
  }

  /**
   * Wraps a `fetch` so every call records its endpoint (host and path only,
   * never the query), status, duration and a summary of the response body.
   * The response handed back to the caller is untouched: the summary reads a
   * clone.
   */
  wrapFetch(fetchImpl: typeof fetch): typeof fetch {
    return async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase()
      const endpoint = describeEndpoint(input)
      const started = Date.now()
      let response: Response
      try {
        response = await fetchImpl(input, init)
      } catch (error) {
        this.record('http', 'error', `${method} ${endpoint} did not complete`, {
          endpoint,
          ms: Date.now() - started,
          error: errorName(error),
        })
        throw error
      }
      const body = await summarizeResponseBody(response)
      this.record(
        'http',
        response.ok ? 'ok' : 'error',
        `${method} ${endpoint} -> ${response.status}`,
        { endpoint, status: response.status, ms: Date.now() - started, body },
      )
      return response
    }
  }
}

function describeEndpoint(input: Parameters<typeof fetch>[0]): string {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : (input as Request).url
  try {
    const url = new URL(raw)
    return `${url.host}${url.pathname}`
  } catch {
    return 'unparseable-url'
  }
}

function errorName(error: unknown): string {
  if (error instanceof Error) {
    return scrubText(`${error.name}: ${error.message}`, MAX_STRING)
  }
  return 'unknown error'
}

async function summarizeResponseBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? ''
  let text: string
  try {
    text = await response.clone().text()
  } catch {
    return { unreadable: true, contentType }
  }
  if (text.length === 0) return { empty: true }
  if (looksLikeEventStream(contentType, text)) {
    // A streamed answer: what diagnoses it is which events came, the final
    // response object, and any error carried inside the stream.
    const streamed = parseResponseStream(text)
    return {
      stream: true,
      eventTypes: streamed.eventTypes,
      failureCode: streamed.failure?.code ?? null,
      final: summarizeValue(streamed.response, 0),
      deltaLength: streamed.deltaText.length,
    }
  }
  try {
    const parsed: unknown = JSON.parse(text)
    // The plan's model catalog is long (instruction templates, plan lists);
    // its ids are what diagnose anything, and the `models` event keeps them.
    if (isModelCatalog(parsed)) {
      return { modelCount: parsed.models.length }
    }
    return summarizeValue(parsed, 0)
  } catch {
    return { contentType, length: text.length }
  }
}

/**
 * Reduces any JSON value to a credential-free summary. Exported for its spec.
 */
export function summarizeValue(value: unknown, depth: number): unknown {
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value
  }
  if (typeof value === 'string') {
    return JWT_PATTERN.test(value) ? '[jwt]' : scrubText(value, MAX_STRING)
  }
  if (depth >= MAX_DEPTH) return '[depth limit]'
  if (Array.isArray(value)) {
    const head = value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => summarizeValue(item, depth + 1))
    return value.length > MAX_ARRAY_ITEMS
      ? [...head, `[+${value.length - MAX_ARRAY_ITEMS} more]`]
      : head
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    const redacted: string[] = []
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (REDACTED_FIELDS.has(key)) {
        redacted.push(key)
        const shapeKey = JWT_FIELDS[key]
        if (shapeKey !== undefined && typeof nested === 'string') {
          out[shapeKey] = describeJwt(nested)
        }
        continue
      }
      out[key] = summarizeValue(nested, depth + 1)
    }
    if (redacted.length > 0) out.redacted = redacted
    return out
  }
  return typeof value
}

/**
 * What a JWT says about the flow, without anything that could stand in for
 * it: the signing algorithm, whether it names a key, the *names* of its
 * claims, whether `nonce` is present, and its lifetime. Issuer, audience and
 * authorized party are kept: they are client and server identifiers, which
 * is exactly what verification compares against.
 */
export function describeJwt(token: string): Record<string, unknown> {
  const [header, payload] = token.split('.')
  const decode = (part: string | undefined): Record<string, unknown> | null => {
    if (!part) return null
    try {
      const parsed: unknown = JSON.parse(
        Buffer.from(part, 'base64url').toString('utf8'),
      )
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : null
    } catch {
      return null
    }
  }
  const head = decode(header)
  const claims = decode(payload)
  if (head === null || claims === null) return { decodable: false }
  const exp = typeof claims.exp === 'number' ? claims.exp : null
  const iat = typeof claims.iat === 'number' ? claims.iat : null
  const short = (value: unknown): unknown =>
    typeof value === 'string'
      ? scrubText(value, 80)
      : Array.isArray(value)
        ? value
            .slice(0, 4)
            .map((item) =>
              typeof item === 'string' ? scrubText(item, 80) : typeof item,
            )
        : value === undefined
          ? undefined
          : typeof value
  return {
    decodable: true,
    alg: typeof head.alg === 'string' ? head.alg : null,
    kidPresent: typeof head.kid === 'string' && head.kid.length > 0,
    claimNames: Object.keys(claims).sort(),
    noncePresent: 'nonce' in claims,
    iss: short(claims.iss),
    aud: short(claims.aud),
    azp: short(claims.azp),
    scope: short(claims.scp ?? claims.scope),
    lifetimeSeconds: exp !== null && iat !== null ? exp - iat : null,
  }
}

function scrubText(text: string, max: number): string {
  const scrubbed = text.replace(EMBEDDED_JWT, '[jwt]').replace(EMAIL, '[email]')
  return scrubbed.length > max
    ? `${scrubbed.slice(0, max)}…(+${scrubbed.length - max})`
    : scrubbed
}

function isModelCatalog(value: unknown): value is { models: unknown[] } {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { models?: unknown }).models)
  )
}
