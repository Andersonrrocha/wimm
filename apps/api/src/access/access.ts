import { createHash, randomBytes } from 'crypto'
import { FeatureFlag, type RegistrationMode } from '@wimm/shared'

/**
 * Hosted-tier access: who may register on this server and which extras each
 * user has. Pure helpers, shared by the API and the operator's admin CLI.
 */

const FLAG_VALUES = new Set<string>(Object.values(FeatureFlag))

/** Keeps only the values this build knows; an unknown stored flag grants nothing. */
export function toFeatureFlags(values: Iterable<string>): FeatureFlag[] {
  const out = new Set<FeatureFlag>()
  for (const v of values) if (FLAG_VALUES.has(v)) out.add(v as FeatureFlag)
  return [...out].sort()
}

/** Parses a space/comma-separated list, rejecting anything that is not a FeatureFlag. */
export function parseFeatureFlagList(raw: string): FeatureFlag[] {
  const parts = raw.split(/[\s,]+/).filter(Boolean)
  const bad = parts.filter((p) => !FLAG_VALUES.has(p))
  if (bad.length > 0) {
    throw new Error(`Unknown feature flag(s): ${bad.join(', ')}. Known: ${[...FLAG_VALUES].join(', ')}`)
  }
  return toFeatureFlags(parts)
}

/**
 * `REGISTRATION_MODE` = open | invite | closed. Unset means open, except that
 * the older `ALLOW_REGISTRATION=false` still closes registration.
 */
export function resolveRegistrationMode(env: {
  REGISTRATION_MODE?: string
  ALLOW_REGISTRATION?: string
}): RegistrationMode {
  const raw = env.REGISTRATION_MODE?.trim().toLowerCase()
  if (raw === 'open' || raw === 'invite' || raw === 'closed') return raw
  if (raw) throw new Error(`REGISTRATION_MODE must be open, invite or closed; got "${env.REGISTRATION_MODE}"`)
  return env.ALLOW_REGISTRATION === 'false' ? 'closed' : 'open'
}

// Crockford base32 without the look-alikes (no I, L, O, U): codes are read
// aloud and typed by hand.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A new invite code, e.g. `K7QM-2XRD-9TBE-H4WN` (80 bits). */
export function generateInviteCode(): string {
  const bytes = randomBytes(16)
  let code = ''
  for (let i = 0; i < 16; i++) code += CODE_ALPHABET[bytes[i]! % 32]
  return code.match(/.{4}/g)!.join('-')
}

/** Case, spaces and dashes do not matter when the invitee types the code. */
export function normalizeInviteCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, '')
}

export function hashInviteCode(code: string): string {
  return createHash('sha256').update(normalizeInviteCode(code)).digest('hex')
}
