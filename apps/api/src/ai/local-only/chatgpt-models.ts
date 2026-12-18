/**
 * Which model plan usage runs on, chosen from what the signed-in account
 * actually offers rather than pinned.
 *
 * Plan usage draws on the user's own ChatGPT allowance, so the lightest text
 * model available is the right one for categorization -- the same trade the
 * Anthropic provider makes with Haiku.
 *
 * The first live run showed that a ChatGPT plan token reaches only the Codex
 * catalog: `gpt-5-mini` was refused with `model_not_found` /
 * `model_not_in_accessible_catalog` ("not supported when using Codex with a
 * ChatGPT account"). So Codex models are tried first, and the provider moves
 * down this ordered list when a model is refused that way.
 *
 * The order is read off the model id, since lists carry no prices: a small
 * Codex model (`-mini`/`-nano`), then any other Codex model, then other
 * `nano`, then other `mini`, then the rest, with `-max` variants last. Models
 * that are not general text models (embeddings, audio, images, realtime,
 * moderation, search) are never chosen.
 */

/**
 * Codex-catalog ids known when this was written, tried after whatever the
 * account's own list offers in the same rank. Not authoritative: the list
 * the account returns, and the refusals, decide.
 */
export const KNOWN_PLAN_MODELS: readonly string[] = [
  'gpt-5.1-codex-mini',
  'gpt-5-codex-mini',
  'gpt-5.2-codex',
  'gpt-5.1-codex',
  'gpt-5-codex',
  'gpt-5.2',
  'gpt-5.1',
  'gpt-5',
]

/** How many models one request may try before giving up. */
export const MAX_MODEL_ATTEMPTS = 6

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
 * The models to try, in order: the account's listed ids and
 * `KNOWN_PLAN_MODELS`, ranked as described above (listed ids first within a
 * rank), without non-text models or any id in `skip`, at most
 * `MAX_MODEL_ATTEMPTS` long.
 */
export function rankModelCandidates(
  listed: readonly string[],
  skip: ReadonlySet<string> = new Set(),
): string[] {
  const rank = (id: string): number => {
    const lower = id.toLowerCase()
    if (lower.includes('max')) return 5
    const codex = lower.includes('codex')
    const small = lower.includes('nano') || lower.includes('mini')
    if (codex && small) return 0
    if (codex) return 1
    if (lower.includes('nano')) return 2
    if (lower.includes('mini')) return 3
    return 4
  }
  const pool: string[] = []
  for (const id of [...listed, ...KNOWN_PLAN_MODELS]) {
    const lower = id.toLowerCase()
    if (NOT_TEXT.some((word) => lower.includes(word))) continue
    if (skip.has(id) || pool.includes(id)) continue
    pool.push(id)
  }
  // `sort` is stable, so equal ranks keep pool order: listed before known.
  return pool
    .map((id, order) => ({ id, order, rank: rank(id) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, MAX_MODEL_ATTEMPTS)
    .map((entry) => entry.id)
}
