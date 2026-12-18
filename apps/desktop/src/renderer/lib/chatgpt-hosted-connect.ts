import type { ChatGptSignInApi } from '../../preload/index'
import { CHATGPT_SIGN_IN_TIMED_OUT_CODE } from './chatgpt-connection-state'

interface Api {
  get<T>(url: string): Promise<{ data: T }>
  post(url: string, body?: unknown): Promise<unknown>
}

/**
 * Hosted (login) package: main runs the browser sign-in on this computer
 * (reusing the OAuth client the server already holds for this user), then
 * the server finishes it with the code. Failures are thrown in the same
 * shape the local `connect` route answers with, so the screen tells a
 * declined or timed-out sign-in apart the same way in both packages.
 */
export async function connectThroughServer(
  api: Api,
  signIn: ChatGptSignInApi | undefined,
): Promise<void> {
  if (!signIn) throw new Error('ChatGPT sign-in is not available in this package.')
  const { data } = await api.get<{ clientId?: unknown }>('/ai/chatgpt/client')
  const clientId = typeof data?.clientId === 'string' ? data.clientId : null
  const result = await signIn.start(clientId)
  if (result.ok) {
    await api.post('/ai/chatgpt/relay', result.relay)
    return
  }
  if (result.reason === 'denied') throw { response: { status: 403 } }
  if (result.reason === 'timeout') {
    throw { response: { status: 408, data: { code: CHATGPT_SIGN_IN_TIMED_OUT_CODE } } }
  }
  throw new Error('ChatGPT sign-in did not complete.')
}
