/**
 * Reads a streamed (server-sent events) Responses API answer.
 *
 * Plan usage requires `stream: true` on every request (OpenAI's "Sign in
 * with ChatGPT" preview limitations), so the answer arrives as SSE events
 * rather than one JSON body. Categorization needs only the finished answer,
 * so the whole stream is read and then reduced to:
 *
 * - `response`: the final response object, from `response.completed` (or
 *   `response.done` / `response.incomplete` / `response.failed`), which has
 *   the same shape as a non-streamed body;
 * - `deltaText`: the concatenated `response.output_text.delta` pieces, for a
 *   stream that ends without a final object;
 * - `failure`: the error a `response.failed` or `error` event carried. Plan
 *   errors such as `subscription_sharing_usage_limit_exceeded` can arrive
 *   this way, mid-stream, on an HTTP 200;
 * - `eventTypes`: the distinct event types seen, in order, for diagnosis.
 */
export interface StreamedAnswer {
  response: Record<string, unknown> | null
  deltaText: string
  failure: { code: string | null } | null
  eventTypes: string[]
}

const FINAL_TYPES = new Set([
  'response.completed',
  'response.done',
  'response.incomplete',
])

export function parseResponseStream(text: string): StreamedAnswer {
  const answer: StreamedAnswer = {
    response: null,
    deltaText: '',
    failure: null,
    eventTypes: [],
  }
  for (const block of text.split(/\r?\n\r?\n/)) {
    let eventName: string | null = null
    const dataLines: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
    }
    if (dataLines.length === 0) continue
    const data = dataLines.join('\n')
    if (data === '[DONE]') continue

    let event: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(data)
      if (typeof parsed !== 'object' || parsed === null) continue
      event = parsed as Record<string, unknown>
    } catch {
      continue
    }
    const type =
      typeof event.type === 'string' ? event.type : (eventName ?? 'unknown')
    if (!answer.eventTypes.includes(type)) answer.eventTypes.push(type)

    if (type === 'response.output_text.delta' && typeof event.delta === 'string') {
      answer.deltaText += event.delta
    } else if (FINAL_TYPES.has(type) && isObject(event.response)) {
      answer.response = event.response
    } else if (type === 'response.failed') {
      if (isObject(event.response)) answer.response = event.response
      answer.failure = { code: codeOf(answer.response?.error) }
    } else if (type === 'error') {
      answer.failure = { code: codeOf(event) ?? codeOf(event.error) }
    }
  }
  return answer
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function codeOf(value: unknown): string | null {
  if (!isObject(value)) return null
  return typeof value.code === 'string' && value.code ? value.code : null
}

/** Whether a body looks like SSE, whatever its content-type says. */
export function looksLikeEventStream(contentType: string, text: string): boolean {
  if (contentType.includes('text/event-stream')) return true
  const start = text.trimStart()
  return start.startsWith('event:') || start.startsWith('data:')
}
