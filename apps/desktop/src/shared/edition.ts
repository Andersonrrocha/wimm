/**
 * Which desktop package this is, fixed at build time (`WIMM_EDITION`, see
 * electron.vite.config.ts). Both come from one codebase and differ only in
 * how the app starts:
 * - `local` (public): profiles on local SQLite, no account, auto-updates
 *   from the public releases.
 * - `hosted` (login): signs in to the operator's server, never opens a local
 *   profile, and never auto-updates -- the public release feed carries the
 *   local package, which must not replace this one.
 *
 * This decides the start screen only. What a signed-in user may use is
 * decided by the server (per-user feature flags), never by this constant.
 */
declare const __WIMM_EDITION__: string | undefined

export type Edition = 'local' | 'hosted'

export const EDITION: Edition =
  typeof __WIMM_EDITION__ !== 'undefined' && __WIMM_EDITION__ === 'hosted' ? 'hosted' : 'local'
