import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  PluggyAccountDto,
  PluggyItemDto,
  PluggyStatusResponse,
  Source,
} from '@wimm/shared'
import type { AxiosError } from 'axios'
import { apiClient } from '../../lib/api-client'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import { Field } from '../../components/ui/field'
import { Input } from '../../components/ui/input'
import { Panel } from '../../components/ui/panel'
import { PasswordInput } from '../../components/ui/password-input'
import { Select } from '../../components/ui/select'

export const PLUGGY_STATUS_QUERY_KEY = ['pluggyStatus'] as const

function apiErrorMessage(err: unknown, fallback: string): string {
  const msg = (err as AxiosError<{ message?: string | string[] }>)?.response?.data?.message
  if (Array.isArray(msg)) return msg.join(' ')
  return typeof msg === 'string' && msg.length > 0 ? msg : fallback
}

/**
 * Meu Pluggy: the user's own Pluggy credentials, the bank connections they
 * copied from the Meu Pluggy dashboard, and which source each account
 * imports into. Syncing itself happens on the Import page.
 */
export function BankSyncTab(): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [itemId, setItemId] = useState('')

  const status = useQuery({
    queryKey: PLUGGY_STATUS_QUERY_KEY,
    queryFn: async () => {
      const { data } = await apiClient.get<PluggyStatusResponse>('/imports/pluggy')
      return data
    },
  })
  const { data: sources = [] } = useQuery({
    queryKey: ['sources'],
    queryFn: async () => {
      const { data } = await apiClient.get<Source[]>('/sources')
      return data
    },
  })

  const onStatus = (data: PluggyStatusResponse): void => {
    qc.setQueryData(PLUGGY_STATUS_QUERY_KEY, data)
  }

  const saveCreds = useMutation({
    mutationFn: async () =>
      (await apiClient.put<PluggyStatusResponse>('/imports/pluggy/credentials', { clientId, clientSecret })).data,
    onSuccess: (data) => {
      onStatus(data)
      setClientId('')
      setClientSecret('')
    },
  })
  const clearCreds = useMutation({
    mutationFn: async () =>
      (await apiClient.delete<PluggyStatusResponse>('/imports/pluggy/credentials')).data,
    onSuccess: onStatus,
  })
  const addItem = useMutation({
    mutationFn: async () =>
      (await apiClient.post<PluggyStatusResponse>('/imports/pluggy/items', { itemId })).data,
    onSuccess: (data) => {
      onStatus(data)
      setItemId('')
    },
  })
  const recheckItem = useMutation({
    mutationFn: async (id: string) =>
      (await apiClient.post<PluggyStatusResponse>(`/imports/pluggy/items/${id}/check`)).data,
    onSuccess: onStatus,
  })
  const removeItem = useMutation({
    mutationFn: async (id: string) =>
      (await apiClient.delete<PluggyStatusResponse>(`/imports/pluggy/items/${id}`)).data,
    onSuccess: onStatus,
  })
  const linkAccount = useMutation({
    mutationFn: async (v: { id: string; sourceId: string | null }) =>
      (await apiClient.put<PluggyStatusResponse>(`/imports/pluggy/accounts/${v.id}`, { sourceId: v.sourceId })).data,
    onSuccess: onStatus,
  })

  const configured = status.data?.configured ?? false
  const items = status.data?.items ?? []
  const mutationError = [saveCreds, clearCreds, addItem, recheckItem, removeItem, linkAccount].find(
    (m) => m.error,
  )?.error

  const onSaveCreds = (e: FormEvent): void => {
    e.preventDefault()
    if (clientId.trim() && clientSecret.trim()) saveCreds.mutate()
  }
  const onAddItem = (e: FormEvent): void => {
    e.preventDefault()
    if (itemId.trim()) addItem.mutate()
  }

  return (
    <Panel>
      <div className="flex flex-col gap-5">
        <div>
          <h2 className="m-0 text-wm-md font-medium text-fg">{t('bankSync.title')}</h2>
          <p className="mt-1.5 max-w-2xl text-wm-sm text-fg-muted">{t('bankSync.subtitle')}</p>
        </div>

        {status.error ? (
          <p className="text-wm-sm text-negative">{t('bankSync.failedLoad')}</p>
        ) : null}
        {mutationError ? (
          <p className="text-wm-sm text-negative">
            {apiErrorMessage(mutationError, t('bankSync.actionFailed'))}
          </p>
        ) : null}

        <section className="flex max-w-md flex-col gap-3">
          <h3 className="m-0 text-wm-md font-medium text-fg">{t('bankSync.credentialsTitle')}</h3>
          {configured ? (
            <div className="flex items-center gap-3">
              <span className="text-wm-sm text-positive">{t('bankSync.credentialsConfigured')}</span>
              <Button
                variant="subtle"
                size="sm"
                disabled={clearCreds.isPending}
                onClick={() => clearCreds.mutate()}
              >
                {t('bankSync.remove')}
              </Button>
            </div>
          ) : (
            <form onSubmit={onSaveCreds} className="flex flex-col gap-3">
              <Field label={t('bankSync.clientId')} hint={t('bankSync.credentialsHint')}>
                <Input
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  autoComplete="off"
                />
              </Field>
              <Field label={t('bankSync.clientSecret')}>
                <PasswordInput
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  autoComplete="off"
                />
              </Field>
              <div>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!clientId.trim() || !clientSecret.trim() || saveCreds.isPending}
                >
                  {saveCreds.isPending ? t('bankSync.checking') : t('bankSync.save')}
                </Button>
              </div>
            </form>
          )}
        </section>

        {configured ? (
          <section className="flex flex-col gap-3">
            <h3 className="m-0 text-wm-md font-medium text-fg">{t('bankSync.connectionsTitle')}</h3>
            <form onSubmit={onAddItem} className="flex max-w-md items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label={t('bankSync.itemId')} hint={t('bankSync.itemIdHint')}>
                  <Input
                    value={itemId}
                    onChange={(e) => setItemId(e.target.value)}
                    autoComplete="off"
                  />
                </Field>
              </div>
              <Button type="submit" variant="primary" disabled={!itemId.trim() || addItem.isPending}>
                {t('bankSync.add')}
              </Button>
            </form>

            {items.length === 0 ? (
              <EmptyState>
                <span>{t('bankSync.noConnections')}</span>
              </EmptyState>
            ) : (
              items.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  sources={sources}
                  busy={recheckItem.isPending || removeItem.isPending || linkAccount.isPending}
                  onRecheck={() => recheckItem.mutate(item.id)}
                  onRemove={() => removeItem.mutate(item.id)}
                  onLink={(id, sourceId) => linkAccount.mutate({ id, sourceId })}
                />
              ))
            )}
          </section>
        ) : null}
      </div>
    </Panel>
  )
}

function ItemCard({
  item,
  sources,
  busy,
  onRecheck,
  onRemove,
  onLink,
}: {
  item: PluggyItemDto
  sources: Source[]
  busy: boolean
  onRecheck: () => void
  onRemove: () => void
  onLink: (accountId: string, sourceId: string | null) => void
}): JSX.Element {
  const { t } = useTranslation()
  const healthy = item.status === 'UPDATED' && !item.errorCode

  return (
    <div className="rounded-sm border border-line bg-surface-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-wm-sm font-medium text-fg">
            {item.connectorName ?? t('bankSync.unknownBank')}
          </span>
          {item.authorizationExpired ? (
            <Badge variant="negative">{t('bankSync.expired')}</Badge>
          ) : (
            <Badge variant={healthy ? 'positive' : 'warning'}>{item.status ?? '—'}</Badge>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="subtle" size="sm" disabled={busy} onClick={onRecheck}>
            {t('bankSync.recheck')}
          </Button>
          <Button variant="subtle" size="sm" disabled={busy} onClick={onRemove}>
            {t('bankSync.remove')}
          </Button>
        </div>
      </div>
      {item.authorizationExpired ? (
        <p className="mt-2 text-wm-sm text-negative">{t('bankSync.expiredHint')}</p>
      ) : !healthy && item.errorCode ? (
        <p className="mt-2 text-wm-sm text-warning">{item.errorCode}</p>
      ) : null}

      {item.accounts.length > 0 ? (
        <div className="wm-table-wrap mt-3">
          <table className="wm-table">
            <thead>
              <tr>
                <th>{t('bankSync.account')}</th>
                <th>{t('bankSync.accountType')}</th>
                <th>{t('bankSync.importInto')}</th>
              </tr>
            </thead>
            <tbody>
              {item.accounts.map((a) => (
                <AccountRow key={a.id} account={a} sources={sources} disabled={busy} onLink={onLink} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}

function AccountRow({
  account,
  sources,
  disabled,
  onLink,
}: {
  account: PluggyAccountDto
  sources: Source[]
  disabled: boolean
  onLink: (accountId: string, sourceId: string | null) => void
}): JSX.Element {
  const { t } = useTranslation()
  // A card imports into a credit-card source, an account into anything else.
  const options = sources
    .filter((s) => (account.type === 'CREDIT') === (s.type === 'CREDIT_CARD'))
    .map((s) => ({ value: s.id, label: s.name }))

  return (
    <tr>
      <td>
        {account.name}
        {account.currencyCode !== 'BRL' ? (
          <span className="ml-1 text-fg-muted">({account.currencyCode})</span>
        ) : null}
      </td>
      <td>{t(`bankSync.type.${account.type}`)}</td>
      <td style={{ minWidth: 220 }}>
        <Select
          value={account.sourceId ?? ''}
          onChange={(v) => onLink(account.id, v === '' ? null : v)}
          options={[{ value: '', label: t('bankSync.notLinked') }, ...options]}
          disabled={disabled}
          ariaLabel={t('bankSync.importInto')}
        />
      </td>
    </tr>
  )
}
