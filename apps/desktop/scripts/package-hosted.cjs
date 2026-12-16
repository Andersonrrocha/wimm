#!/usr/bin/env node
/**
 * Builds the hosted (login) desktop package: the same app as `package`, but
 * it signs in to the operator's server instead of opening local profiles
 * (see src/shared/edition.ts). It is never published -- the operator hands
 * it out himself -- so it gets its own app id (installs beside the public
 * app, with its own data folder) and `--publish never`.
 *
 *   WIMM_API_URL=https://wimm.example.com/api pnpm --filter @wimm/desktop run package:hosted
 *
 * Extra arguments go to electron-builder (e.g. `-- --linux AppImage`).
 */
const { spawnSync } = require('child_process')

const env = { ...process.env, WIMM_EDITION: 'hosted' }
if (!env.WIMM_API_URL) {
  console.error('package:hosted needs WIMM_API_URL, e.g. https://wimm.example.com/api')
  process.exit(1)
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', env, shell: process.platform === 'win32' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('pnpm', ['exec', 'electron-vite', 'build'])
run('pnpm', [
  'exec',
  'electron-builder',
  '--publish',
  'never',
  '--config.appId=com.wimm.desktop.hosted',
  '--config.productName=Wimm Hosted',
  '--config.directories.output=release-hosted',
  ...process.argv.slice(2),
])
