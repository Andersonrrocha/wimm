/**
 * Build-time settings for the two desktop packages (see
 * src/shared/edition.ts). Read by electron.vite.config.ts from:
 *
 *   WIMM_EDITION   local (default) | hosted
 *   WIMM_API_URL   hosted only: the operator's API base, e.g.
 *                  https://wimm.example.com/api (https required, except
 *                  http://localhost / 127.0.0.1 for development)
 */
export type BuildEdition =
  | { edition: 'local' }
  | { edition: 'hosted'; apiUrl: string; apiOrigin: string }

export function resolveBuildEdition(env: {
  WIMM_EDITION?: string
  WIMM_API_URL?: string
}): BuildEdition {
  const edition = (env.WIMM_EDITION ?? 'local').trim().toLowerCase()
  if (edition === 'local') return { edition: 'local' }
  if (edition !== 'hosted') {
    throw new Error(`WIMM_EDITION must be "local" or "hosted"; got "${env.WIMM_EDITION}"`)
  }
  const raw = env.WIMM_API_URL?.trim()
  if (!raw) throw new Error('WIMM_EDITION=hosted needs WIMM_API_URL (e.g. https://wimm.example.com/api)')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`WIMM_API_URL is not a URL: "${raw}"`)
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error(`WIMM_API_URL must use https (http only for localhost); got "${raw}"`)
  }
  if (url.search || url.hash || url.username || url.password) {
    throw new Error('WIMM_API_URL must not carry credentials, a query or a fragment')
  }
  return { edition: 'hosted', apiUrl: raw.replace(/\/+$/, ''), apiOrigin: url.origin }
}

/**
 * Adds the hosted API's origin to the page's `connect-src`, the one CSP
 * directive the hosted package needs widened. Everything else stays 'self'.
 */
export function widenConnectSrc(html: string, origin: string): string {
  const pattern = /connect-src 'self';/
  if (!pattern.test(html)) throw new Error("index.html CSP has no \"connect-src 'self';\" to widen")
  return html.replace(pattern, `connect-src 'self' ${origin};`)
}
