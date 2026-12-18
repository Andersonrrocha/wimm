import { Logger } from '@nestjs/common'
import type { AiProvider } from '../ai-provider.interface'
import {
  buildPrompt,
  mapSuggestions,
  type RawSuggestions,
} from '../categorize-suggestions'
import type {
  AiCategorizeCandidate,
  AiCategorizeInput,
  AiCategorizeResult,
} from '../dto/categorize-batch.dto'
import type { ChatGptConnectionStore } from './chatgpt-connection.store'
import type { DiagnosticsRecorder } from './chatgpt-diagnostics'
import { parseModelIds, rankModelCandidates } from './chatgpt-models'
import { looksLikeEventStream, parseResponseStream } from './chatgpt-stream'
import {
  ChatGptRefreshRetryableError,
  type ChatGptRefreshService,
} from './chatgpt-refresh.service'

const RESPONSES_URL = 'https://api.openai.com/v1/responses'

const MODELS_URL = 'https://api.openai.com/v1/models'

/**
 * How long the model chosen from the account's list is reused before the
 * list is read again. A refused request drops it at once.
 */
const MODEL_CACHE_MS = 6 * 60 * 60 * 1000

/*
 * No `max_output_tokens`: plan usage rejects it (OpenAI's "Sign in with
 * ChatGPT" preview limitations list it as unsupported, with `temperature`,
 * `top_p`, `metadata`, `user` and others). The structured-output schema
 * bounds the answer instead.
 */

/** Bounds the request, so a call that never settles cannot hold an import open. */
const REQUEST_TIMEOUT_MS = 60_000

/**
 * What the Responses API must return. `strict: true` requires every object to
 * list all its properties as `required` and to set `additionalProperties:
 * false`, which Anthropic's tool schema does not need. The *fields* are the
 * same as that provider's `submit_categorizations` input, so one result
 * validation (`mapSuggestions`) serves both.
 */
const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: {
            type: 'integer',
            description: 'The transaction index from the input list.',
          },
          categoryId: {
            type: ['string', 'null'],
            description:
              'Best matching category id from the candidate list, or null when no candidate fits with reasonable confidence.',
          },
          confidence: {
            type: 'number',
            description: 'Confidence score from 0 (uncertain) to 1 (certain).',
          },
        },
        required: ['index', 'categoryId', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['suggestions'],
  additionalProperties: false,
} as const

/**
 * The transport-specific prompt line. Anthropic's names its forced tool; there
 * is no tool here, the answer is the structured response itself.
 */
const SUBMIT_INSTRUCTION =
  'Return one suggestion per transaction in the structured response.'

/**
 * Why a ChatGPT request failed, in terms a caller can act on.
 *
 * `code` is the API's own error code when it sent one, `retryable` says
 * whether asking again later can help, and `status` is the HTTP status (or
 * `null` when no response arrived). **The message is always static**: it is
 * chosen from what `code` and `status` say, never copied from the response, so
 * nothing the server or the network stack said -- which could echo a request --
 * ends up in a log line. The original error, when there is one, is on `cause`.
 */
export class ChatGptRequestError extends Error {
  // `lib` stops at ES2021 here, so `ErrorOptions` is not available.
  readonly cause?: unknown
  readonly status: number | null
  readonly code: string | null
  readonly retryable: boolean

  constructor(
    message: string,
    details: {
      status: number | null
      code: string | null
      retryable: boolean
      cause?: unknown
    },
  ) {
    super(message)
    this.name = 'ChatGptRequestError'
    this.status = details.status
    this.code = details.code
    this.retryable = details.retryable
    // Non-enumerable, as a native `cause` is, so it stays out of
    // `JSON.stringify`, a spread, and any log line that serialises the object.
    Object.defineProperty(this, 'cause', {
      value: details.cause,
      enumerable: false,
      writable: false,
      configurable: true,
    })
  }
}

/**
 * The `subscription_sharing_*` codes ChatGPT plan sharing answers with, each
 * kept distinct because each has a different cause and a different remedy.
 * Collapsing them into "AI unavailable" would tell a user who reached their
 * own limit the same thing as one whose workspace cannot use sharing at all.
 *
 * A `Map`, not an object literal: the code comes off the wire, and
 * `table['constructor']` on a plain object finds `Object`'s own property.
 */
const SHARING_FAILURES = new Map<string, { message: string; retryable: boolean }>([
  [
    'subscription_sharing_user_not_eligible',
    {
      message:
        'This ChatGPT account or workspace cannot use plan sharing, so it cannot be used for categorization.',
      retryable: false,
    },
  ],
  [
    'subscription_sharing_usage_limit_exceeded',
    {
      message:
        "A ChatGPT plan-sharing limit was reached. These limits are the user's own usage and per-app limits in ChatGPT Settings; they can be raised there or wait for the reset.",
      retryable: false,
    },
  ],
  [
    'subscription_sharing_usage_unavailable',
    {
      message:
        'ChatGPT could not check plan usage just now. Trying again later may work.',
      retryable: true,
    },
  ],
  [
    'subscription_sharing_unsupported_capability',
    {
      message:
        'The categorization request used a capability that ChatGPT plan sharing does not support.',
      retryable: false,
    },
  ],
  [
    'subscription_sharing_route_not_supported',
    {
      message:
        'The categorization request used a route that ChatGPT plan sharing does not support.',
      retryable: false,
    },
  ],
  [
    'subscription_sharing_invalid_user',
    {
      message:
        'ChatGPT could not validate the subscription context for this account.',
      retryable: false,
    },
  ],
  [
    'subscription_sharing_user_unavailable',
    {
      message:
        'This ChatGPT account or workspace is temporarily unavailable. Trying again later may work.',
      retryable: true,
    },
  ],
])

/**
 * What the provider needs from the outside, as one object so a spec can
 * substitute each piece without a DI container (the same shape
 * `ChatGptRefreshService` uses).
 */
export interface ChatGptOAuthProviderDeps {
  /** Resolves, and refreshes when needed, the access token. */
  refresh: Pick<ChatGptRefreshService, 'accessTokenFor'>
  /**
   * Where `sharing` comes from. The refresh service does not report it; the
   * store's `status` does, and carries no credential.
   */
  store: Pick<ChatGptConnectionStore, 'status'>
  fetchImpl: typeof fetch
  /** Per-request timeout; defaults to 60 seconds. */
  timeoutMs?: number
  /** Where each stop is recorded for the live diagnosis; optional. */
  diagnostics?: DiagnosticsRecorder
}

/**
 * The result of `testConnection`: where the check stopped and what it was
 * told. `stage` names the step: `connection` (none stored), `scope` (plan
 * usage not granted), `token` (no usable access token), `request` (the API
 * refused; `status` and `code` say how) or `response` (it answered -- `ok`
 * says whether the answer was usable). `model` is the model the API says it
 * ran, which is how a renamed or substituted model shows up.
 */
export interface ChatGptConnectionTest {
  ok: boolean
  stage: SkipStage | 'request' | 'response'
  message: string
  status: number | null
  code: string | null
  /** The model chosen from the account's list, when one was. */
  requestedModel: string | null
  model: string | null
  latencyMs: number
}

type SkipStage = 'connection' | 'scope' | 'token'

type RunOutcome =
  | { kind: 'skipped'; stage: SkipStage; message: string }
  | { kind: 'failed'; error: ChatGptRequestError }
  | { kind: 'no_output'; message: string; model: string | null }
  | { kind: 'answered'; suggestions: RawSuggestions; model: string | null }

/** One fictitious row for `testConnection`: no user data leaves the machine. */
const TEST_TRANSACTIONS: AiCategorizeInput[] = [
  { index: 0, description: 'SUPERMARKET EXAMPLE 123', amount: '42.90' },
]
const TEST_CANDIDATES: AiCategorizeCandidate[] = [
  { id: 'test-groceries', name: 'Groceries' },
  { id: 'test-transport', name: 'Transport' },
]

/**
 * Categorizes a batch of import rows through the user's own ChatGPT plan, via
 * the Responses API ("plan usage").
 *
 * The prompt and the validation of the answer are `categorize-suggestions.ts`,
 * shared with the Anthropic provider; only the transport is this class's.
 *
 * **Never gates an import.** No connection, `sharing` off, a token that cannot
 * be had (`null`, or a retryable refresh failure) all return `[]` -- "no
 * suggestions this time" -- rather than throwing. A request the API refuses
 * does throw a `ChatGptRequestError`, which the caller already catches and
 * logs; that is a different thing from there being nothing to try.
 *
 * **`store: false`.** The request body holds transaction descriptions and
 * amounts. It tells OpenAI not to retain the request, which for a personal
 * finance app is a privacy property, not a performance option.
 *
 * **A 401 is retried at most once**, by asking the refresh service for a
 * token again -- and only when that returns a *different* token. The refresh
 * service decides expiry from the local clock, so when OpenAI's clock is
 * ahead of ours it returns the same string, and re-posting it would send the
 * transaction descriptions and amounts again for a provably identical 401.
 * `accessTokenFor` refreshing early covers request latency, and a resumed
 * rotation can hand back a token that has since expired; one retry closes
 * those. A second would be a loop.
 *
 * **No credential in a log, an error message or a result.** The token goes in
 * one header. Every error message here is static, and a failure of `fetch`
 * itself is wrapped rather than rethrown, since what a network stack says about
 * a failed request is not ours to vouch for.
 *
 * Local compositions only: this lives under `ai/local-only/`, which the hosted
 * root must never reach (see `scripts/verify-ai-hosted-composition.ts`).
 */
export class ChatGptOAuthProvider implements AiProvider {
  private readonly logger = new Logger(ChatGptOAuthProvider.name)

  readonly id = 'chatgpt-oauth' as const

  private readonly refresh: ChatGptOAuthProviderDeps['refresh']
  private readonly store: ChatGptOAuthProviderDeps['store']
  private readonly fetchImpl: typeof fetch
  private readonly diagnostics: DiagnosticsRecorder | undefined
  /**
   * Per user, because one hosted server serves several ChatGPT accounts and
   * each plan has its own catalog: the model the plan last accepted...
   */
  private readonly cachedModels = new Map<string, { id: string; at: number }>()
  /** ...and the models it refused as outside its catalog (not tried again). */
  private readonly unavailableModels = new Map<string, Set<string>>()

  constructor(deps: ChatGptOAuthProviderDeps) {
    this.refresh = deps.refresh
    this.store = deps.store
    this.diagnostics = deps.diagnostics
    const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS
    this.fetchImpl = (input, init) =>
      deps.fetchImpl(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  }

  /**
   * Whether a connection exists that this provider could read, from the
   * store's own `status` -- one local, decrypt-and-discard read. No refresh,
   * no network call: the contract on `AiProvider.hasCredentialFor` says
   * selection must stay cheap, and asking the authorization server whether a
   * user *might* be offered a suggestion would spend a token rotation on a
   * question.
   *
   * `sharing` is deliberately NOT part of this. A connected plan that cannot
   * share is a failure at call time with its own message
   * (`SHARING_FAILURES` above, surfaced as `ai.chatgpt.sharingNotEnabled`),
   * not an absent credential -- folding it in here would make the settings
   * panel say "not connected" about an account that plainly is, and would
   * silently route a user to their other credential instead of telling them
   * what to fix in ChatGPT.
   *
   * `status` returns no secret and this returns a bare boolean, so nothing
   * about the credential escapes either way.
   */
  async hasCredentialFor(userId: string): Promise<boolean> {
    const status = await this.store.status(userId)
    return status.connected
  }

  async categorizeBatch(args: {
    userId: string
    transactions: AiCategorizeInput[]
    candidates: AiCategorizeCandidate[]
  }): Promise<AiCategorizeResult[]> {
    if (args.transactions.length === 0 || args.candidates.length === 0) {
      return []
    }
    const outcome = await this.run(
      args.userId,
      args.transactions,
      args.candidates,
    )
    switch (outcome.kind) {
      case 'skipped':
      case 'no_output':
        return []
      case 'failed':
        throw outcome.error
      case 'answered':
        this.diagnostics?.record(
          'categorize',
          'ok',
          `${outcome.model ?? 'ChatGPT'} answered for ${args.transactions.length} row(s)`,
        )
        return mapSuggestions(outcome.suggestions, args.candidates)
    }
  }

  /**
   * One minimal categorization of a synthetic row, through exactly the path
   * an import takes (status, token, request shape, the 401 retry, output
   * parsing), reporting *where* it stopped instead of the silent `[]` an
   * import gets. Behind the settings panel's "Test connection" button: the
   * live check for release blocker 3 without having to import a file.
   *
   * The row is fictitious, so no user data is sent. Like every result here,
   * the returned value has no field a credential could ride in.
   */
  async testConnection(userId: string): Promise<ChatGptConnectionTest> {
    const started = Date.now()
    const finish = (
      partial: Omit<ChatGptConnectionTest, 'latencyMs' | 'requestedModel'>,
    ): ChatGptConnectionTest => {
      const result = {
        ...partial,
        requestedModel: this.cachedModels.get(userId)?.id ?? null,
        latencyMs: Date.now() - started,
      }
      this.diagnostics?.record(
        'test',
        result.ok ? 'ok' : 'error',
        `${result.stage}: ${result.message}`,
        { status: result.status, errorCode: result.code, model: result.model },
      )
      return result
    }

    let outcome: RunOutcome
    try {
      outcome = await this.run(userId, TEST_TRANSACTIONS, TEST_CANDIDATES)
    } catch (error) {
      return finish({
        ok: false,
        stage: 'token',
        message: (error as Error).message,
        status: null,
        code: null,
        model: null,
      })
    }

    switch (outcome.kind) {
      case 'skipped':
        return finish({
          ok: false,
          stage: outcome.stage,
          message: outcome.message,
          status: null,
          code: null,
          model: null,
        })
      case 'failed':
        return finish({
          ok: false,
          stage: 'request',
          message: outcome.error.message,
          status: outcome.error.status,
          code: outcome.error.code,
          model: null,
        })
      case 'no_output':
        return finish({
          ok: false,
          stage: 'response',
          message: outcome.message,
          status: 200,
          code: null,
          model: outcome.model,
        })
      case 'answered': {
        const mapped = mapSuggestions(outcome.suggestions, TEST_CANDIDATES)
        return finish({
          ok: true,
          stage: 'response',
          message: `Answered with ${mapped.length} valid suggestion(s).`,
          status: 200,
          code: null,
          model: outcome.model,
        })
      }
    }
  }

  /**
   * The request itself, shared by `categorizeBatch` and `testConnection`.
   * Returns where it stopped rather than collapsing every stop into `[]`;
   * the two callers decide what each means to them. Throws only what the
   * refresh service throws and does not classify as retryable.
   */
  private async run(
    userId: string,
    transactions: AiCategorizeInput[],
    candidates: AiCategorizeCandidate[],
  ): Promise<RunOutcome> {
    // Checked before a token is asked for: with `sharing` off there is nothing
    // a refresh could help with, so none is made.
    const status = await this.store.status(userId)
    if (!status.connected) {
      return this.skip('connection', 'ChatGPT is not connected.')
    }
    if (!status.sharing) {
      return this.skip(
        'scope',
        'The sign-in did not grant plan usage (scope chatgpt.tokens.use.direct), so nothing is sent.',
      )
    }

    const token = await this.accessToken(userId)
    if (token === null) {
      return this.skip('token', 'No usable access token could be had just now.')
    }

    const models = await this.modelCandidates(userId, token)
    if (models.length === 0) {
      return this.fail(
        new ChatGptRequestError('No ChatGPT model is left to try.', {
          status: null,
          code: null,
          retryable: false,
        }),
      )
    }

    let model = models[0]
    let response!: Response
    let code: string | null = null
    for (const [attempt, candidate] of models.entries()) {
      model = candidate
      // `store: false` and `stream: true` are both required for plan usage.
      // `store: false` is also a privacy property here: the body holds
      // transaction descriptions and amounts.
      const body = JSON.stringify({
        model,
        store: false,
        stream: true,
        // Plan usage takes `input` only as a list of items ("Input must be
        // a list"), and refuses system-role items: one user message.
        input: [
          {
            type: 'message',
            role: 'user',
            content: [
              {
                type: 'input_text',
                text: buildPrompt(transactions, candidates, SUBMIT_INSTRUCTION),
              },
            ],
          },
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'submit_categorizations',
            strict: true,
            schema: RESPONSE_SCHEMA,
          },
        },
      })
      const sent = await this.send(userId, token, body)
      if ('kind' in sent) return sent
      ;({ response, code } = sent)

      // Outside the plan's catalog: the request was refused before anything
      // ran, so try the next model rather than failing the whole batch.
      const outsideCatalog =
        response.status === 400 && code === 'model_not_found'
      if (!outsideCatalog) break
      this.refusedModels(userId).add(model)
      const next = models[attempt + 1]
      this.diagnostics?.record(
        'models',
        'info',
        next === undefined
          ? `${model} is not in the plan's catalog; no model left to try`
          : `${model} is not in the plan's catalog; trying ${next}`,
      )
    }

    if (!response.ok) {
      // A refusal may mean the chosen model is not offered any more; read
      // the list again next time rather than repeating it for hours.
      this.cachedModels.delete(userId)
      return this.fail(failure(response.status, code))
    }
    // Accepted, so this is the model to start from for a while.
    if (this.cachedModels.get(userId)?.id !== model) {
      this.cachedModels.set(userId, { id: model, at: Date.now() })
    }

    const answer = await readAnswer(response)
    if (answer.kind === 'unreadable') {
      return this.fail(
        new ChatGptRequestError('ChatGPT response could not be parsed.', {
          status: response.status,
          code: null,
          retryable: false,
        }),
      )
    }
    if (answer.kind === 'failed') {
      // An error delivered inside the stream, on an HTTP 200.
      this.cachedModels.delete(userId)
      return this.fail(failure(response.status, answer.code))
    }
    const answeredModel = responseModel(answer.data) ?? model

    const text = answer.text
    if (text === null) {
      return this.noOutput('ChatGPT response had no output text', answeredModel)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return this.noOutput('ChatGPT output text was not valid JSON', answeredModel)
    }
    if (typeof parsed !== 'object' || parsed === null) {
      return this.noOutput('ChatGPT output text was not a JSON object', answeredModel)
    }
    return {
      kind: 'answered',
      suggestions: parsed as RawSuggestions,
      model: answeredModel,
    }
  }

  private refusedModels(userId: string): Set<string> {
    let refused = this.unavailableModels.get(userId)
    if (refused === undefined) {
      refused = new Set<string>()
      this.unavailableModels.set(userId, refused)
    }
    return refused
  }

  /**
   * The models to try, in order (`chatgpt-models.ts`). A model the plan has
   * accepted is reused alone for `MODEL_CACHE_MS`; otherwise the ranking is
   * rebuilt from `GET /v1/models` with the user's own token (the plan's
   * catalog), leaving out models the plan already refused.
   */
  private async modelCandidates(userId: string, token: string): Promise<string[]> {
    const cached = this.cachedModels.get(userId)
    if (cached !== undefined && Date.now() - cached.at < MODEL_CACHE_MS) {
      return [cached.id]
    }
    let listed: string[] = []
    try {
      const response = await this.fetchImpl(MODELS_URL, {
        method: 'GET',
        headers: { authorization: `Bearer ${token}` },
        redirect: 'error',
      })
      if (response.ok) listed = parseModelIds(await response.json())
    } catch {
      // Recorded by the diagnostic fetch wrapper; the known ids still apply.
    }
    const refused = this.refusedModels(userId)
    const models = rankModelCandidates(listed, refused)
    this.diagnostics?.record(
      'models',
      models.length === 0 ? 'error' : 'info',
      `Trying in order: ${models.join(', ') || 'nothing'}`,
      { available: listed, refused: [...refused] },
    )
    return models
  }

  /**
   * One POST, plus one more with a fresh token after an unexplained 401.
   * Returns a stop when no usable token could be had.
   */
  private async send(
    userId: string,
    token: string,
    body: string,
  ): Promise<{ response: Response; code: string | null } | RunOutcome> {
    let response: Response
    try {
      response = await this.post(token, body)
    } catch (error) {
      return this.fail(error as ChatGptRequestError)
    }
    let code = response.ok ? null : await readErrorCode(response)

    // An error the API names tells us why; a fresh token does not change it.
    // Only an unexplained 401 is worth one more try.
    if (response.status === 401 && !isSharingCode(code)) {
      const retryToken = await this.accessToken(userId)
      if (retryToken === null) {
        return this.skip(
          'token',
          'The access token was rejected and no new one could be had.',
        )
      }
      // Only re-send when the token actually changed. `accessTokenFor`
      // decides expiry from the LOCAL clock, so if OpenAI's clock is ahead
      // of ours it hands back the very same string -- and re-posting it
      // would transmit the user's transaction descriptions and amounts a
      // second time for a provably identical 401. For a personal-finance
      // app that second transmission is the part that matters, not the
      // wasted round trip.
      if (retryToken === token) {
        this.logger.warn(
          'ChatGPT rejected the access token and refreshing returned the same one; not retrying.',
        )
        return this.fail(failure(response.status, code))
      }
      try {
        response = await this.post(retryToken, body)
      } catch (error) {
        return this.fail(error as ChatGptRequestError)
      }
      code = response.ok ? null : await readErrorCode(response)
    }
    return { response, code }
  }

  private skip(stage: SkipStage, message: string): RunOutcome {
    this.diagnostics?.record(
      'categorize',
      'info',
      `skipped at ${stage}: ${message}`,
    )
    return { kind: 'skipped', stage, message }
  }

  private fail(error: ChatGptRequestError): RunOutcome {
    this.diagnostics?.record('categorize', 'error', error.message, {
      status: error.status,
      errorCode: error.code,
      retryable: error.retryable,
    })
    return { kind: 'failed', error }
  }

  private noOutput(message: string, model: string | null): RunOutcome {
    this.logger.warn(message)
    this.diagnostics?.record('categorize', 'error', message, { model })
    return { kind: 'no_output', message, model }
  }

  /**
   * A usable access token, or `null` for "no suggestions this time".
   *
   * `null` from the refresh service means there is no connection that can
   * supply one. A `ChatGptRefreshRetryableError` means something transient
   * failed, and the connection is intact. Neither is a reason to fail an
   * import, so both end the same way. Anything else is not something this
   * method understands, and is left to propagate.
   */
  private async accessToken(userId: string): Promise<string | null> {
    try {
      return await this.refresh.accessTokenFor(userId)
    } catch (error) {
      if (error instanceof ChatGptRefreshRetryableError) {
        this.diagnostics?.record('token', 'error', error.message)
        return null
      }
      throw error
    }
  }

  private async post(token: string, body: string): Promise<Response> {
    try {
      return await this.fetchImpl(RESPONSES_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        // `fetch` follows a 307/308 and re-sends the body, which here is the
        // user's transactions. Refuse instead of following.
        redirect: 'error',
        body,
      })
    } catch (cause) {
      throw new ChatGptRequestError('ChatGPT request could not reach the API.', {
        status: null,
        code: null,
        retryable: true,
        cause,
      })
    }
  }
}

function isSharingCode(code: string | null): code is string {
  return code !== null && SHARING_FAILURES.has(code)
}

/**
 * The error for a non-OK response, with a message chosen rather than copied.
 *
 * `code` is kept on the error only when it is one of the codes this file
 * knows. An unrecognised one is whatever the server chose to write, and it is
 * an enumerable property of an object that callers log; the same reasoning
 * keeps it out of the message.
 */
function failure(status: number, code: string | null): ChatGptRequestError {
  if (isSharingCode(code)) {
    const known = SHARING_FAILURES.get(code)!
    return new ChatGptRequestError(known.message, {
      status,
      code,
      retryable: known.retryable,
    })
  }
  if (status === 400 && code === 'model_not_found') {
    return new ChatGptRequestError(
      'None of the models tried is available to this ChatGPT plan.',
      { status, code: null, retryable: false },
    )
  }
  if (status === 401) {
    return new ChatGptRequestError(
      'ChatGPT rejected the access token (status 401); ChatGPT may need to be reconnected.',
      { status, code: null, retryable: false },
    )
  }
  return new ChatGptRequestError(`ChatGPT request failed (status ${status}).`, {
    status,
    code: null,
    retryable: status === 429 || status >= 500,
  })
}

/**
 * The text the model produced.
 *
 * The REST response nests it under `output[].content[]`; `output_text` at the
 * top level is what the official SDKs add for convenience. Both are read, so
 * this does not depend on which one the endpoint returns.
 */
type Answer =
  | { kind: 'unreadable' }
  | { kind: 'failed'; code: string | null }
  | { kind: 'read'; data: unknown; text: string | null }

/**
 * A successful response's answer, streamed (`chatgpt-stream.ts`) or, should
 * the API ever answer a plan request with one JSON body, not.
 */
async function readAnswer(response: Response): Promise<Answer> {
  let raw: string
  try {
    raw = await response.text()
  } catch {
    return { kind: 'unreadable' }
  }
  if (looksLikeEventStream(response.headers.get('content-type') ?? '', raw)) {
    const streamed = parseResponseStream(raw)
    if (streamed.failure !== null) {
      return { kind: 'failed', code: streamed.failure.code }
    }
    const text =
      outputText(streamed.response) ??
      (streamed.deltaText === '' ? null : streamed.deltaText)
    return { kind: 'read', data: streamed.response, text }
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    // Never quoted: a malformed body is not ours to repeat.
    return { kind: 'unreadable' }
  }
  return { kind: 'read', data, text: outputText(data) }
}

/** The model the Responses API says it ran, when it says one. */
function responseModel(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const model = (data as { model?: unknown }).model
  return typeof model === 'string' && model ? model : null
}

function outputText(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const record = data as { output_text?: unknown; output?: unknown }
  if (typeof record.output_text === 'string') return record.output_text
  if (!Array.isArray(record.output)) return null

  const parts: string[] = []
  for (const item of record.output as unknown[]) {
    if (typeof item !== 'object' || item === null) continue
    const message = item as { type?: unknown; content?: unknown }
    if (message.type !== 'message' || !Array.isArray(message.content)) continue
    for (const part of message.content as unknown[]) {
      if (typeof part !== 'object' || part === null) continue
      const piece = part as { type?: unknown; text?: unknown }
      // A refusal is a part of another type, with no `text` to read.
      if (piece.type === 'output_text' && typeof piece.text === 'string') {
        parts.push(piece.text)
      }
    }
  }
  return parts.length > 0 ? parts.join('') : null
}

/**
 * The API's own error code from a non-OK body, or `null`. Two shapes, as the
 * refresh service reads them: `{ error: { code } }` and a bare `{ error }`
 * string. An unreadable body is not an error here, just "no code".
 */
async function readErrorCode(response: Response): Promise<string | null> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null) return null
  const error = (body as { error?: unknown }).error
  if (typeof error === 'string') return error
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code
    return typeof code === 'string' ? code : null
  }
  return null
}
