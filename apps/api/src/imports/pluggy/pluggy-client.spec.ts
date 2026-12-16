import {
  PluggyApiError,
  PluggyClient,
  PluggyCredentialsError,
  PluggyItemNotFoundError,
  type FetchLike,
} from './pluggy-client'

type Call = { url: string; method?: string; headers?: Record<string, string>; body?: string }

function fakeFetch(routes: Record<string, (call: Call) => { status: number; body: unknown }>) {
  const calls: Call[] = []
  const impl: FetchLike = async (url, init) => {
    const call = { url, ...init }
    calls.push(call)
    const path = url.replace('https://api.pluggy.ai', '')
    const key = Object.keys(routes).find((k) => path.startsWith(k))
    const res = key ? routes[key]!(call) : { status: 404, body: {} }
    return { status: res.status, ok: res.status < 300, json: async () => res.body }
  }
  return { impl, calls }
}

const creds = { clientId: 'client-id', clientSecret: 'client-secret' }
const auth = () => ({ status: 200, body: { apiKey: 'api-key' } })

describe('PluggyClient', () => {
  it('authenticates once and sends the api key, never the secret, to data endpoints', async () => {
    const { impl, calls } = fakeFetch({
      '/auth': auth,
      '/accounts': () => ({ status: 200, body: { results: [{ id: 'a1' }] } }),
    })
    const client = new PluggyClient(creds, impl)
    await client.listAccounts('item-1')
    await client.listAccounts('item-1')

    expect(calls.filter((c) => c.url.endsWith('/auth'))).toHaveLength(1)
    const data = calls.filter((c) => !c.url.endsWith('/auth'))
    expect(data).toHaveLength(2)
    for (const c of data) {
      expect(c.headers).toEqual({ 'X-API-KEY': 'api-key' })
      expect(JSON.stringify(c)).not.toContain('client-secret')
    }
  })

  it('follows the v2 transactions cursor until next is null', async () => {
    const { impl, calls } = fakeFetch({
      '/auth': auth,
      '/v2/transactions': (c) =>
        c.url.includes('after=')
          ? { status: 200, body: { results: [{ id: 't2' }], next: null } }
          : { status: 200, body: { results: [{ id: 't1' }], next: '?accountId=acc&after=abc' } },
    })
    const rows = await new PluggyClient(creds, impl).listTransactions('acc', '2026-09-01')
    expect(rows.map((r) => r.id)).toEqual(['t1', 't2'])
    const first = calls.find((c) => c.url.includes('/v2/transactions'))!
    expect(first.url).toContain('accountId=acc')
    expect(first.url).toContain('dateFrom=2026-09-01')
    expect(first.url).not.toMatch(/pageSize|page=/)
  })

  it('pages through bills', async () => {
    const { impl } = fakeFetch({
      '/auth': auth,
      '/bills': (c) =>
        c.url.endsWith('page=1')
          ? { status: 200, body: { results: [{ id: 'b1' }], totalPages: 2 } }
          : { status: 200, body: { results: [{ id: 'b2' }], totalPages: 2 } },
    })
    const bills = await new PluggyClient(creds, impl).listBills('acc')
    expect(bills.map((b) => b.id)).toEqual(['b1', 'b2'])
  })

  it('reports rejected credentials, a missing item and other API errors distinctly', async () => {
    const rejected = fakeFetch({ '/auth': () => ({ status: 401, body: {} }) })
    await expect(new PluggyClient(creds, rejected.impl).authenticate()).rejects.toBeInstanceOf(
      PluggyCredentialsError,
    )

    const missing = fakeFetch({ '/auth': auth, '/items/': () => ({ status: 404, body: {} }) })
    await expect(new PluggyClient(creds, missing.impl).getItem('nope')).rejects.toBeInstanceOf(
      PluggyItemNotFoundError,
    )

    const gone = fakeFetch({
      '/auth': auth,
      '/v2/transactions': () => ({ status: 410, body: { codeDescription: 'ENDPOINT_DEPRECATED' } }),
    })
    const err = await new PluggyClient(creds, gone.impl)
      .listTransactions('acc', '2026-09-01')
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PluggyApiError)
    expect((err as PluggyApiError).message).toContain('410 (ENDPOINT_DEPRECATED)')
    expect((err as PluggyApiError).message).not.toContain('client-secret')
  })
})
