import { FeatureFlag } from '@wimm/shared'
import {
  generateInviteCode,
  hashInviteCode,
  parseFeatureFlagList,
  resolveRegistrationMode,
  toFeatureFlags,
} from './access'

describe('hosted access helpers', () => {
  it('keeps only known flags, deduplicated', () => {
    expect(toFeatureFlags(['SERVER_AI', 'NOPE', 'SERVER_AI'])).toEqual([FeatureFlag.SERVER_AI])
  })

  it('parses a flag list and rejects unknown names', () => {
    expect(parseFeatureFlagList('SERVER_AI, ')).toEqual([FeatureFlag.SERVER_AI])
    expect(parseFeatureFlagList('')).toEqual([])
    expect(() => parseFeatureFlagList('SERVER_AI ADMIN')).toThrow(/ADMIN/)
  })

  it('resolves the registration mode, honouring the older ALLOW_REGISTRATION switch', () => {
    expect(resolveRegistrationMode({})).toBe('open')
    expect(resolveRegistrationMode({ ALLOW_REGISTRATION: 'false' })).toBe('closed')
    expect(resolveRegistrationMode({ REGISTRATION_MODE: 'Invite', ALLOW_REGISTRATION: 'false' })).toBe('invite')
    expect(() => resolveRegistrationMode({ REGISTRATION_MODE: 'friends' })).toThrow(/REGISTRATION_MODE/)
  })

  it('generates readable codes whose hash ignores case, spaces and dashes', () => {
    const code = generateInviteCode()
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/)
    expect(generateInviteCode()).not.toBe(code)
    expect(hashInviteCode(code.toLowerCase().replace(/-/g, ' '))).toBe(hashInviteCode(code))
    expect(hashInviteCode(code)).toMatch(/^[0-9a-f]{64}$/)
  })
})
