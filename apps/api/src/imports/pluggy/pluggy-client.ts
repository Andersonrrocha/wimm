/**
 * Minimal Pluggy REST client for Meu Pluggy (https://docs.pluggy.ai).
 *
 * Only what the bank-sync import reads: items, accounts, transactions and
 * card bills. Transactions use `GET /v2/transactions` (cursor pagination);
 * the page-based `GET /transactions` answers 410 for applications created
 * after 2026-06-02 and is retired for everyone on 2026-12-31. Bills are still
 * page-based.
 *
 * Credentials never leave this object: they are sent to `POST /auth` only,
 * and the short-lived API key it returns goes in `X-API-KEY`. Error messages
 * carry Pluggy's status and code, never a credential.
 */

export const PLUGGY_API_BASE_URL = 'https://api.pluggy.ai'

export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>

export type PluggyCredentials = { clientId: string; clientSecret: string }

export type PluggyItem = {
  id: string
  status: string
  executionStatus?: string | null
  connector?: { name?: string | null } | null
  error?: { code?: string | null; message?: string | null } | null
  consentExpiresAt?: string | null
}

export type PluggyAccount = {
  id: string
  type: string
  subtype?: string | null
  name: string
  marketingName?: string | null
  currencyCode: string
}

export type PluggyTransaction = {
  id: string
  date: string
  description: string
  amount: number
  amountInAccountCurrency?: number | null
  currencyCode: string
  type: string
  status: string
  category?: string | null
  operationType?: string | null
  creditCardMetadata?: {
    billId?: string | null
    /** `YYYY-MM`: the month of the closing of the bill the row is expected on. */
    billForecastDate?: string | null
    installmentNumber?: number | null
    totalInstallments?: number | null
  } | null
}

export type PluggyBill = {
  id: string
  dueDate: string
  billClosingDate?: string | null
  totalAmount: number
}

/** Pluggy rejected the client id / secret. */
export class PluggyCredentialsError extends Error {}

/** Pluggy has no item with this id for these credentials. */
export class PluggyItemNotFoundError extends Error {}

/** Any other non-2xx answer, or an answer that is not what the docs describe. */
export class PluggyApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message)
  }
}

type Paged<T> = { results?: T[]; totalPages?: number }

export class PluggyClient {
  private apiKey: string | null = null

  constructor(
    private readonly credentials: PluggyCredentials,
    private readonly fetchImpl: FetchLike,
    private readonly baseUrl: string = PLUGGY_API_BASE_URL,
  ) {}

  /** Authenticates (once per client). Throws {@link PluggyCredentialsError} when rejected. */
  async authenticate(): Promise<void> {
    if (this.apiKey) return
    const res = await this.fetchImpl(`${this.baseUrl}/auth`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId: this.credentials.clientId,
        clientSecret: this.credentials.clientSecret,
      }),
    })
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new PluggyCredentialsError('Pluggy rejected the client id or secret')
    }
    const body = (await this.readJson(res, '/auth')) as { apiKey?: unknown }
    if (typeof body.apiKey !== 'string' || body.apiKey.length === 0) {
      throw new PluggyApiError('Pluggy /auth returned no apiKey', res.status)
    }
    this.apiKey = body.apiKey
  }

  async getItem(itemId: string): Promise<PluggyItem> {
    const res = await this.get(`/items/${encodeURIComponent(itemId)}`)
    if (res.status === 404 || res.status === 400) {
      throw new PluggyItemNotFoundError('Pluggy has no item with this id')
    }
    return (await this.readJson(res, '/items')) as PluggyItem
  }

  async listAccounts(itemId: string): Promise<PluggyAccount[]> {
    const res = await this.get(`/accounts?itemId=${encodeURIComponent(itemId)}`)
    const body = (await this.readJson(res, '/accounts')) as Paged<PluggyAccount>
    return body.results ?? []
  }

  /** All transactions of an account in `[dateFrom, dateTo]` (yyyy-mm-dd), following the cursor. */
  async listTransactions(
    accountId: string,
    dateFrom: string,
    dateTo?: string,
  ): Promise<PluggyTransaction[]> {
    const params = new URLSearchParams({ accountId, dateFrom })
    if (dateTo) params.set('dateTo', dateTo)
    let next: string | null = `?${params.toString()}`
    const out: PluggyTransaction[] = []
    // Bounded so a misbehaving cursor cannot loop forever (500 rows per page).
    for (let page = 0; next && page < 200; page++) {
      const res = await this.get(`/v2/transactions${next}`)
      const body = (await this.readJson(res, '/v2/transactions')) as {
        results?: PluggyTransaction[]
        next?: string | null
      }
      out.push(...(body.results ?? []))
      next = typeof body.next === 'string' && body.next.length > 0 ? body.next : null
    }
    return out
  }

  async listBills(accountId: string): Promise<PluggyBill[]> {
    const out: PluggyBill[] = []
    for (let page = 1; page <= 50; page++) {
      const res = await this.get(
        `/bills?accountId=${encodeURIComponent(accountId)}&page=${page}`,
      )
      const body = (await this.readJson(res, '/bills')) as Paged<PluggyBill>
      out.push(...(body.results ?? []))
      if (page >= (body.totalPages ?? 1)) break
    }
    return out
  }

  private async get(path: string): Promise<Awaited<ReturnType<FetchLike>>> {
    await this.authenticate()
    return this.fetchImpl(`${this.baseUrl}${path}`, {
      headers: { 'X-API-KEY': this.apiKey! },
    })
  }

  private async readJson(
    res: Awaited<ReturnType<FetchLike>>,
    what: string,
  ): Promise<unknown> {
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      body = null
    }
    if (!res.ok) {
      const code =
        body && typeof body === 'object' && 'codeDescription' in body
          ? String((body as { codeDescription: unknown }).codeDescription)
          : undefined
      throw new PluggyApiError(
        `Pluggy ${what} answered ${res.status}${code ? ` (${code})` : ''}`,
        res.status,
        code,
      )
    }
    if (!body || typeof body !== 'object') {
      throw new PluggyApiError(`Pluggy ${what} returned no JSON body`, res.status)
    }
    return body
  }
}
