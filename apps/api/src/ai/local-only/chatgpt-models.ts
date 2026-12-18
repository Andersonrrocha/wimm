/**
 * Which model plan usage runs on, chosen from what the signed-in account
 * actually offers rather than pinned.
 *
 * Plan usage draws on the user's own ChatGPT allowance, so the cheapest text
 * model available is the right one for categorization -- the same trade the
 * Anthropic provider makes with Haiku. The set of models exposed through
 * plan sharing is the account's, not ours, and it changes over time, so the
 * list comes from `GET /v1/models` with the user's own token.
 *
 * "Cheapest" is read off the model id, since the list carries no prices:
 * `nano` before `mini` before anything else. Models that are not general
 * text models (embeddings, audio, images, realtime, moderation, search) are
 * never chosen.
 */

/** Used only when the account's list cannot be read or has nothing usable. */
export const FALLBACK_MODEL = 'gpt-5-mini'

const NOT_TEXT = [
  'embedding',
  'audio',
  'tts',
  'whisper',
  'transcribe',
  'image',
  'dall-e',
  'realtime',
  'moderation',
  'search',
  'computer-use',
]

/**
 * The model ids in a `/v1/models` body, leniently: the documented shape is
 * `{ data: [{ id }] }`, and plan-sharing lists are reported to mark entries
 * hidden, so an entry with `visible: false` or a hidden `visibility` is left
 * out. Anything unreadable yields an empty list, never a throw.
 */
export function parseModelIds(body: unknown): string[] {
  if (typeof body !== 'object' || body === null) return []
  const record = body as { data?: unknown; models?: unknown }
  const entries = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : []
  const ids: string[] = []
  for (const entry of entries as unknown[]) {
    if (typeof entry === 'string') {
      ids.push(entry)
      continue
    }
    if (typeof entry !== 'object' || entry === null) continue
    const model = entry as {
      id?: unknown
      slug?: unknown
      visible?: unknown
      visibility?: unknown
    }
    if (model.visible === false) continue
    if (
      typeof model.visibility === 'string' &&
      ['hidden', 'hide', 'none'].includes(model.visibility.toLowerCase())
    ) {
      continue
    }
    const id =
      typeof model.id === 'string' && model.id
        ? model.id
        : typeof model.slug === 'string' && model.slug
          ? model.slug
          : null
    if (id !== null && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * The cheapest usable text model in `ids`, or `null` when none is usable.
 * Ties keep the account's own order.
 */
export function pickCheapestModel(ids: readonly string[]): string | null {
  const rank = (id: string): number => {
    const lower = id.toLowerCase()
    if (lower.includes('nano')) return 0
    if (lower.includes('mini')) return 1
    return 2
  }
  let best: string | null = null
  for (const id of ids) {
    const lower = id.toLowerCase()
    if (NOT_TEXT.some((word) => lower.includes(word))) continue
    if (best === null || rank(id) < rank(best)) best = id
  }
  return best
}
