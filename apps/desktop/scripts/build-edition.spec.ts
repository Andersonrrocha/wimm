import { resolveBuildEdition, widenConnectSrc } from './build-edition'

describe('resolveBuildEdition', () => {
  it('defaults to the local package', () => {
    expect(resolveBuildEdition({})).toEqual({ edition: 'local' })
    expect(resolveBuildEdition({ WIMM_EDITION: 'local', WIMM_API_URL: 'https://x.test/api' })).toEqual({
      edition: 'local',
    })
  })

  it('needs an https API URL for the hosted package', () => {
    expect(resolveBuildEdition({ WIMM_EDITION: 'hosted', WIMM_API_URL: 'https://wimm.example.com/api/' })).toEqual({
      edition: 'hosted',
      apiUrl: 'https://wimm.example.com/api',
      apiOrigin: 'https://wimm.example.com',
    })
    expect(resolveBuildEdition({ WIMM_EDITION: 'hosted', WIMM_API_URL: 'http://localhost:3000/api' })).toMatchObject({
      apiOrigin: 'http://localhost:3000',
    })
    expect(() => resolveBuildEdition({ WIMM_EDITION: 'hosted' })).toThrow(/WIMM_API_URL/)
    expect(() => resolveBuildEdition({ WIMM_EDITION: 'hosted', WIMM_API_URL: 'http://wimm.example.com/api' })).toThrow(
      /https/,
    )
    expect(() =>
      resolveBuildEdition({ WIMM_EDITION: 'hosted', WIMM_API_URL: 'https://u:p@wimm.example.com/api' }),
    ).toThrow(/credentials/)
    expect(() => resolveBuildEdition({ WIMM_EDITION: 'family' })).toThrow(/WIMM_EDITION/)
  })
})

describe('widenConnectSrc', () => {
  const csp = `<meta content="default-src 'self'; connect-src 'self'; object-src 'none';" />`

  it("adds the origin to connect-src only", () => {
    expect(widenConnectSrc(csp, 'https://wimm.example.com')).toBe(
      `<meta content="default-src 'self'; connect-src 'self' https://wimm.example.com; object-src 'none';" />`,
    )
  })

  it('fails loudly when the CSP no longer has the expected directive', () => {
    expect(() => widenConnectSrc('<meta content="default-src \'self\'" />', 'https://x.test')).toThrow(/connect-src/)
  })
})
