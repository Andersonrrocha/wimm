/**
 * Which model plan usage runs on, chosen from what the signed-in account
 * actually offers rather than pinned.
 *
 * Plan usage draws on the user's own ChatGPT allowance, so the lightest text
 * model available is the right one for categorization -- the same trade the
 * Anthropic provider makes with Haiku.
 *
 * A ChatGPT plan token reaches only the Codex catalog, and `GET /v1/models`
 * with that token returns exactly that catalog, as
 * `{ models: [{ slug, visibility, supported_in_api, priority, ... }] }` in
 * priority order (live run, 2026-12-18). Ids outside it are refused with
 * `model_not_found` / `model_not_in_accessible_catalog`.
 *
 * The order is read off the id, since the list carries no prices: the small
 * tiers (`luna`, `nano`, `mini`, `lite`) first, then the rest, `-max`
 * variants last, keeping the account's order within each. Models that are
 * not general text models (embeddings, audio, images, realtime, moderation,
 * search) and Codex's own helper models are never chosen.
 */

/**
 * Ids seen in a plan's catalog on 2026-12-18, tried only when the account's
 * list cannot be read. The list, when there is one, decides.
 */
export const KNOWN_PLAN_MODELS: readonly string[] = ['gpt-6-luna', 'gpt-5.6-luna']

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
  'auto-review',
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
      supported_in_api?: unknown
    }
    if (model.visible === false) continue
    if (model.supported_in_api === false) continue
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
 * The models to try, in order: the account's listed ids, or
 * `KNOWN_PLAN_MODELS` when it listed none, ranked as described above,
 * without non-text models or any id in `skip`, at most `MAX_MODEL_ATTEMPTS`.
 */
export function rankModelCandidates(
  listed: readonly string[],
  skip: ReadonlySet<string> = new Set(),
): string[] {
  const rank = (id: string): number => {
    const lower = id.toLowerCase()
    if (lower.includes('max')) return 2
    if (['luna', 'nano', 'mini', 'lite'].some((tier) => lower.includes(tier))) {
      return 0
    }
    return 1
  }
  const source = listed.length > 0 ? listed : KNOWN_PLAN_MODELS
  const pool: string[] = []
  for (const id of source) {
    const lower = id.toLowerCase()
    if (NOT_TEXT.some((word) => lower.includes(word))) continue
    if (skip.has(id) || pool.includes(id)) continue
    pool.push(id)
  }
  // Equal ranks keep the account's order, which is its priority order.
  return pool
    .map((id, order) => ({ id, order, rank: rank(id) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, MAX_MODEL_ATTEMPTS)
    .map((entry) => entry.id)
}
