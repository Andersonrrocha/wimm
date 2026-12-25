import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext } from 'react-router-dom'
import {
  groupSourcesForImportSelect,
  type Category,
  type CategorizationRule,
  type CommitImportRequest,
  type CommitImportResponse,
  type ImportPreviewResponse,
  type ImportPreviewRow,
  type PluggyStatusResponse,
  type Source,
} from '@wimm/shared'
import type { AxiosError } from 'axios'
import { apiClient } from '../lib/api-client'
import { TRANSFER_SUGGESTIONS_QUERY_KEY } from '../components/transfer-suggestions-modal'
import { buildCategoryOptionGroups } from '../lib/category-label'
import { PageHeader } from '../components/ui/page-header'
import { Select } from '../components/ui/select'
import { FileUp } from 'lucide-react'
import { cn } from '../lib/cn'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Field } from '../components/ui/field'
import { Panel } from '../components/ui/panel'
import { DatePicker } from '../components/ui/date-picker'
import { PLUGGY_STATUS_QUERY_KEY } from './settings/bank-sync-tab'
import { CsvMappingModal } from '../components/csv-mapping-modal'
import {
  SaveAsRuleModal,
  suggestPatternFromDescription,
} from '../components/save-as-rule-modal'
import { dateFnsLocaleForLang } from '../lib/date-fns-locale'
import { formatMediumDate } from '../lib/dates'
import type { QuickAddTab } from '../components/quick-add-modal'

type OutletCtx = {
  openQuickAdd: (tab?: QuickAddTab) => void
}

function formatMoney(amount: string): string {
  const n = Number.parseFloat(amount)
  if (Number.isNaN(n)) return amount
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function ImportsPage(): JSX.Element {
  const { t, i18n } = useTranslation()
  const dfLocale = useMemo(
    () => dateFnsLocaleForLang(i18n.language),
    [i18n.language],
  )
  const qc = useQueryClient()
  const { openQuickAdd } = useOutletContext<OutletCtx>()
  const [sourceId, setSourceId] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null)
  const [includeByFingerprint, setIncludeByFingerprint] = useState<
    Record<string, boolean>
  >({})
  const [categoryByFingerprint, setCategoryByFingerprint] = useState<
    Record<string, string>
  >({})
  const [lastCommit, setLastCommit] = useState<CommitImportResponse | null>(null)
  const [mappingModalOpen, setMappingModalOpen] = useState(false)

  const { data: sources = [] } = useQuery({
    queryKey: ['sources'],
    queryFn: async () => {
      const { data } = await apiClient.get<Source[]>('/sources')
      return data
    },
  })

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const { data } = await apiClient.get<Category[]>('/categories')
      return data
    },
  })

  const categoryNameById = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of categories) m.set(c.id, c.name)
    return m
  }, [categories])

  const { leadingOptions: importCatLeadingExpense, optionGroups: importCatExpenseGroups } = useMemo(
    () =>
      buildCategoryOptionGroups(categories, t, {
        filterType: 'EXPENSE',
        leadingLabel: t('transactions.uncategorized'),
      }),
    [categories, t],
  )
  const { leadingOptions: importCatLeadingIncome, optionGroups: importCatIncomeGroups } = useMemo(
    () =>
      buildCategoryOptionGroups(categories, t, {
        filterType: 'INCOME',
        leadingLabel: t('transactions.uncategorized'),
      }),
    [categories, t],
  )

  const { bankAccounts, creditCards, other } = useMemo(
    () => groupSourcesForImportSelect(sources),
    [sources],
  )

  const sourceSelectGroups = useMemo(() => {
    const toOpt = (s: Source) => ({ value: s.id, label: s.name })
    const groups: { label: string; options: { value: string; label: string }[] }[] =
      []
    if (bankAccounts.length > 0) {
      groups.push({
        label: t('imports.sourceGroupBank'),
        options: bankAccounts.map(toOpt),
      })
    }
    if (creditCards.length > 0) {
      groups.push({
        label: t('imports.sourceGroupCreditCard'),
        options: creditCards.map(toOpt),
      })
    }
    if (other.length > 0) {
      groups.push({
        label: t('imports.sourceGroupOther'),
        options: other.map(toOpt),
      })
    }
    return groups
  }, [bankAccounts, creditCards, other, t])

  const selectedSource = useMemo(
    () => sources.find((s) => s.id === sourceId),
    [sources, sourceId],
  )
  const showCreditCardImportNote = selectedSource?.type === 'CREDIT_CARD'
  const isCsvFile = !!file && /\.csv$/i.test(file.name)

  // Reads the same key `CsvMappingModal` itself queries -- react-query
  // dedupes the two into a single request, and this is purely so the button
  // below can say "Edit column mapping" once a mapping already exists for
  // this source, instead of always saying "Map columns".
  const { data: savedCsvMapping } = useQuery({
    queryKey: ['csvSourceMapping', sourceId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/imports/csv-mapping/${sourceId}`)
      return data as { mapping: unknown; columnCount: number } | null
    },
    enabled: isCsvFile && !!sourceId,
  })

  const showPreview = (data: ImportPreviewResponse): void => {
    setPreview(data)
    const next: Record<string, boolean> = {}
    const nextCat: Record<string, string> = {}
    for (const row of data.rows) {
      next[row.fingerprint] = !row.isDuplicate
      // Prefer the rule match; fall back to AI when present and no rule fired.
      nextCat[row.fingerprint] =
        row.suggestedCategoryId ?? row.aiSuggestedCategoryId ?? ''
    }
    setIncludeByFingerprint(next)
    setCategoryByFingerprint(nextCat)
  }

  const previewMut = useMutation({
    mutationFn: async (payload: { file: File; sourceId: string }) => {
      const form = new FormData()
      form.append('file', payload.file)
      form.append('sourceId', payload.sourceId)
      const { data } = await apiClient.post<ImportPreviewResponse>(
        '/imports/preview',
        form,
      )
      return data
    },
    onSuccess: showPreview,
  })

  // Meu Pluggy: a source linked to a bank account can be synced instead of
  // uploading a file. The sync returns the same preview a file does.
  const { data: pluggyStatus } = useQuery({
    queryKey: PLUGGY_STATUS_QUERY_KEY,
    queryFn: async () => {
      const { data } = await apiClient.get<PluggyStatusResponse>('/imports/pluggy')
      return data
    },
  })
  const linkedPluggy = useMemo(() => {
    if (!sourceId || !pluggyStatus?.configured) return null
    for (const item of pluggyStatus.items) {
      const account = item.accounts.find((a) => a.sourceId === sourceId)
      if (account) return { item, account }
    }
    return null
  }, [pluggyStatus, sourceId])
  const [syncFrom, setSyncFrom] = useState('')

  const syncMut = useMutation({
    mutationFn: async (payload: { sourceId: string; dateFrom: string }) => {
      const { data } = await apiClient.post<ImportPreviewResponse>(
        '/imports/pluggy/preview',
        {
          sourceId: payload.sourceId,
          ...(payload.dateFrom ? { dateFrom: payload.dateFrom } : {}),
        },
      )
      return data
    },
    onSuccess: showPreview,
    // The sync re-reads the connection's status (e.g. an expired authorization).
    onSettled: () => void qc.invalidateQueries({ queryKey: PLUGGY_STATUS_QUERY_KEY }),
  })

  const commitMut = useMutation({
    mutationFn: async (body: CommitImportRequest) => {
      const { data } = await apiClient.post<CommitImportResponse>(
        '/imports/commit',
        body,
      )
      return data
    },
    onSuccess: async (data) => {
      setLastCommit(data)
      await qc.invalidateQueries({ queryKey: ['transactions'] })
      await qc.invalidateQueries({ queryKey: ['reports'] })
      await qc.invalidateQueries({ queryKey: TRANSFER_SUGGESTIONS_QUERY_KEY })
      setPreview(null)
      setFile(null)
      setIncludeByFingerprint({})
      setCategoryByFingerprint({})
    },
  })

  const selectedRows = useMemo(() => {
    if (!preview) return []
    return preview.rows.filter((r) => includeByFingerprint[r.fingerprint])
  }, [preview, includeByFingerprint])

  const canCommit =
    preview &&
    selectedRows.length > 0 &&
    !commitMut.isPending &&
    !previewMut.isPending &&
    !syncMut.isPending

  const handlePreview = (e: FormEvent): void => {
    e.preventDefault()
    if (!file || !sourceId) return
    setLastCommit(null)
    previewMut.mutate({ file, sourceId })
  }

  const handleCommit = (): void => {
    if (!preview || !sourceId) return
    const rows = selectedRows.map((r) => {
      const categoryId = categoryByFingerprint[r.fingerprint] ?? ''
      return {
        occurredAt: r.occurredAt,
        kind: r.kind,
        amount: Number.parseFloat(r.amount),
        description: r.description,
        ...(categoryId ? { categoryId } : {}),
        ...(r.installmentCurrent != null && r.installmentTotal != null
          ? {
              installmentCurrent: r.installmentCurrent,
              installmentTotal: r.installmentTotal,
            }
          : {}),
        ...(r.statementBilling ? { statementBilling: r.statementBilling } : {}),
      }
    })
    if (rows.length === 0) return
    const body: CommitImportRequest = {
      sourceId,
      fileName: preview.fileName,
      format: preview.format,
      rows,
      ...(preview.statementBilling
        ? { statementBilling: preview.statementBilling }
        : {}),
    }
    commitMut.mutate(body)
  }

  const toggleInclude = useCallback((row: ImportPreviewRow) => {
    setIncludeByFingerprint((prev) => ({
      ...prev,
      [row.fingerprint]: !prev[row.fingerprint],
    }))
  }, [])

  const [saveAsRuleTarget, setSaveAsRuleTarget] = useState<{
    pattern: string
    categoryId: string
    categoryName: string
  } | null>(null)

  const saveRuleMut = useMutation({
    mutationFn: async (body: {
      pattern: string
      categoryId: string
    }): Promise<CategorizationRule> => {
      const { data } = await apiClient.post<CategorizationRule>(
        '/categorization-rules',
        {
          pattern: body.pattern,
          categoryId: body.categoryId,
          matchType: 'CONTAINS',
          // High priority so the rule wins over future system fallbacks.
          priority: 100,
          active: true,
        },
      )
      return data
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['rules'] })
    },
  })

  const toggleAll = (select: boolean): void => {
    if (!preview) return
    const next: Record<string, boolean> = {}
    for (const row of preview.rows) {
      next[row.fingerprint] = select && !row.isDuplicate
    }
    setIncludeByFingerprint(next)
  }

  return (
    <div className="mx-auto flex max-w-container flex-col gap-3.5">
      <PageHeader
        eyebrow={t('imports.eyebrow')}
        title={t('imports.statementTitle')}
        subtitle={t('imports.statementSubtitle')}
      />

      <Panel>
        <Panel.Header>
          <div>
            <Panel.Title>{t('imports.uploadTitle')}</Panel.Title>
            <Panel.Subtitle>
              {t('imports.needSource')}{' '}
              <button
                type="button"
                className="wm-link"
                onClick={() => openQuickAdd('source')}
              >
                {t('imports.createOne')}
              </button>
              .
            </Panel.Subtitle>
          </div>
        </Panel.Header>

        <form onSubmit={handlePreview} className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-3">
            <div className="min-w-0 flex-1">
              <Field label={t('imports.source')}>
                <Select
                  value={sourceId}
                  onChange={setSourceId}
                  leadingOptions={[
                    { value: '', label: t('imports.selectSource') },
                  ]}
                  optionGroups={sourceSelectGroups}
                  placeholder={t('imports.selectSource')}
                  required
                  ariaLabel={t('imports.source')}
                />
              </Field>
            </div>
            <div className="min-w-0 flex-1">
              <Field label={t('imports.fileLabel')}>
                <span className="group relative flex min-h-10 items-center gap-2.5 rounded-sm border border-dashed border-line-strong bg-well px-2.5 text-wm-md transition duration-wm-fast ease-wm focus-within:border-accent hover:border-accent">
                  <FileUp className="size-4 shrink-0 text-fg-muted" aria-hidden />
                  <span className={cn('min-w-0 truncate', file ? 'text-fg' : 'text-fg-muted')}>
                    {file ? file.name : t('imports.pickFile')}
                  </span>
                  {/* On top and invisible, so a click, a drop and the keyboard all still work. */}
                  <input
                    type="file"
                    accept=".csv,.ofx,.qfx,.pdf,application/pdf,text/csv,application/x-ofx,application/ofx"
                    onChange={(e) => {
                      setPreview(null)
                      setCategoryByFingerprint({})
                      setFile(e.target.files?.[0] ?? null)
                    }}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </span>
              </Field>
            </div>
            <div className="flex shrink-0 sm:pb-px">
              <Button
                type="submit"
                variant="primary"
                disabled={!file || !sourceId || previewMut.isPending}
                className="w-full sm:w-auto"
              >
                {previewMut.isPending
                  ? t('imports.parsing')
                  : t('imports.preview')}
              </Button>
            </div>
          </div>
          {isCsvFile && sourceId ? (
            <div>
              <Button
                type="button"
                variant="subtle"
                size="sm"
                onClick={() => setMappingModalOpen(true)}
              >
                {savedCsvMapping
                  ? t('imports.mapping.editButton')
                  : t('imports.mapping.mapButton')}
              </Button>
            </div>
          ) : null}
          {linkedPluggy ? (
            <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-end sm:gap-3">
              <div className="min-w-0 flex-1 text-wm-sm text-fg-muted">
                {t('imports.pluggy.linked', {
                  name: [linkedPluggy.item.connectorName, linkedPluggy.account.name]
                    .filter(Boolean)
                    .join(' · '),
                })}
                {linkedPluggy.item.authorizationExpired ? (
                  <div className="mt-1 text-negative">{t('bankSync.expiredHint')}</div>
                ) : null}
              </div>
              <Field label={t('imports.pluggy.from')} hint={t('imports.pluggy.fromHint')}>
                <DatePicker
                  value={syncFrom}
                  onChange={setSyncFrom}
                  ariaLabel={t('imports.pluggy.from')}
                />
              </Field>
              <div className="flex shrink-0 sm:pb-px">
                <Button
                  type="button"
                  variant="primary"
                  disabled={syncMut.isPending || previewMut.isPending}
                  onClick={() => {
                    setLastCommit(null)
                    syncMut.mutate({ sourceId, dateFrom: syncFrom })
                  }}
                  className="w-full sm:w-auto"
                >
                  {syncMut.isPending ? t('imports.pluggy.syncing') : t('imports.pluggy.sync')}
                </Button>
              </div>
            </div>
          ) : null}
          {showCreditCardImportNote ? (
            <p className="max-w-2xl text-wm-sm leading-relaxed text-fg-muted">
              {t('imports.creditCardImportDisclaimer')}
            </p>
          ) : null}
        </form>

        {previewMut.error && (
          <p className="text-wm-sm text-negative">
            {previewErrorMessage(previewMut.error, t('imports.previewFailed'))}
          </p>
        )}
        {syncMut.error && (
          <p className="text-wm-sm text-negative">
            {previewErrorMessage(syncMut.error, t('imports.pluggy.syncFailed'))}
          </p>
        )}
        {lastCommit && (
          <p className="text-wm-sm text-positive">
            {t('imports.commitSuccess', {
              created: lastCommit.created,
              skipped: lastCommit.skippedDuplicates,
            })}
          </p>
        )}
      </Panel>

      {preview && (
        <Panel flush className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] pb-3.5 pt-[18px]">
            <div>
              <Panel.Title>
                {preview.fileName} <Badge variant="neutral">{preview.format}</Badge>
              </Panel.Title>
              <Panel.Subtitle>
                {t('imports.rowsParsedLead', { parsed: preview.totalParsed })} ·{' '}
                <span className="text-positive">
                  {t('imports.rowsParsedNew', { count: preview.newCount })}
                </span>
                {' · '}
                <span className="text-warning">
                  {t('imports.rowsParsedDup', {
                    count: preview.duplicateCount,
                  })}
                </span>
              </Panel.Subtitle>
            </div>
            <div className="flex gap-2">
              <Button variant="subtle" size="sm" onClick={() => toggleAll(true)}>
                {t('imports.selectNew')}
              </Button>
              <Button variant="subtle" size="sm" onClick={() => toggleAll(false)}>
                {t('imports.clearAll')}
              </Button>
            </div>
          </div>

          {preview.parserWarnings && preview.parserWarnings.length > 0 ? (
            <details
              className="border-b border-line bg-surface-2 px-[18px] py-3"
              open
            >
              <summary className="cursor-pointer select-none text-wm-sm font-medium text-fg marker:text-fg">
                {t('imports.parserWarningsTitle')}{' '}
                <span className="font-normal text-fg-muted">
                  ({preview.parserWarnings.length})
                </span>
              </summary>
              <ul className="mt-3 list-disc space-y-2 pl-5 text-wm-sm">
                {preview.parserWarnings.map((w, i) => {
                  const severity = w.severity ?? 'warning'
                  return (
                    <li
                      key={`${w.code}-${i}`}
                      className={
                        severity === 'info' ? 'text-fg-muted' : 'text-warning'
                      }
                    >
                      <span className="font-mono text-[0.7rem] opacity-90">
                        [{t(`imports.parserSeverity.${severity}`)}] {w.code}
                      </span>
                      <div className="mt-0.5 text-fg">{w.message}</div>
                      {w.rawBlock ?? w.rawLine ? (
                        <pre className="mt-1 max-w-full overflow-x-auto whitespace-pre-wrap break-all font-mono text-[0.65rem] text-fg-muted">
                          {w.rawBlock ?? w.rawLine}
                        </pre>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </details>
          ) : null}

          <div className="max-h-[55vh] overflow-auto">
            <table className="wm-table">
              <thead>
                <tr>
                  <th style={{ width: 56 }}>{t('imports.colInclude')}</th>
                  <th>{t('imports.colDate')}</th>
                  <th>{t('imports.colKind')}</th>
                  <th className="text-right">{t('imports.colAmount')}</th>
                  <th>{t('imports.colDescription')}</th>
                  <th>{t('imports.colCategory')}</th>
                  <th>{t('imports.colMatch')}</th>
                  <th>{t('imports.colStatus')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => {
                  const on = includeByFingerprint[row.fingerprint] ?? false
                  const isIncome = row.kind === 'INCOME'
                  return (
                    <tr
                      key={row.fingerprint}
                      className={
                        row.isDuplicate && !on ? 'opacity-55' : undefined
                      }
                    >
                      <td>
                        <input
                          type="checkbox"
                          className="wm-check"
                          checked={on}
                          onChange={() => toggleInclude(row)}
                          disabled={row.isDuplicate}
                          title={
                            row.isDuplicate
                              ? t('imports.duplicateTooltip')
                              : undefined
                          }
                        />
                      </td>
                      <td className="wm-muted">
                        {formatMediumDate(row.occurredAt, dfLocale)}
                      </td>
                      <td>
                        <Badge variant={isIncome ? 'positive' : 'neutral'}>
                          {isIncome
                            ? t('transactions.kindIncome')
                            : t('transactions.kindExpense')}
                        </Badge>
                      </td>
                      <td className="wm-td--num text-right font-semibold">
                        {formatMoney(row.amount)}
                      </td>
                      <td className="wm-td--desc">{row.description}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <Select
                          value={categoryByFingerprint[row.fingerprint] ?? ''}
                          onChange={(v) => {
                            setCategoryByFingerprint((prev) => ({
                              ...prev,
                              [row.fingerprint]: v,
                            }))
                          }}
                          leadingOptions={isIncome ? importCatLeadingIncome : importCatLeadingExpense}
                          optionGroups={isIncome ? importCatIncomeGroups : importCatExpenseGroups}
                          placeholder={t('transactions.uncategorized')}
                          disabled={row.isDuplicate}
                          ariaLabel={t('transactions.categorySelectRowAria')}
                          minWidth={200}
                        />
                      </td>
                      <td>
                        <MatchCell
                          row={row}
                          onSaveAsRule={(catId) => {
                            const name =
                              categoryNameById.get(catId) ??
                              t('transactions.uncategorized')
                            setSaveAsRuleTarget({
                              pattern: suggestPatternFromDescription(
                                row.description,
                              ),
                              categoryId: catId,
                              categoryName: name,
                            })
                          }}
                        />
                      </td>
                      <td>
                        {row.isDuplicate ? (
                          <Badge variant="warning">
                            {t('imports.badgeDuplicate')}
                          </Badge>
                        ) : (
                          <Badge variant="positive">{t('imports.badgeNew')}</Badge>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-line-soft px-[18px] py-3.5">
            <span className="text-wm-sm text-fg-muted">
              {t('imports.selectedOf', {
                selected: selectedRows.length,
                total: preview.rows.length,
              })}
            </span>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setPreview(null)
                  setFile(null)
                  setCategoryByFingerprint({})
                }}
              >
                {t('imports.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={handleCommit}
                disabled={!canCommit}
              >
                {commitMut.isPending
                  ? t('quickAdd.saving')
                  : t('imports.importCount', {
                      count: selectedRows.length,
                    })}
              </Button>
            </div>
          </div>

          {commitMut.isError && (
            <p className="px-[18px] pb-3.5 text-wm-sm text-negative">
              {t('imports.commitError')}
            </p>
          )}
        </Panel>
      )}

      {file && isCsvFile ? (
        <CsvMappingModal
          open={mappingModalOpen}
          onClose={() => setMappingModalOpen(false)}
          sourceId={sourceId}
          sourceName={selectedSource?.name ?? ''}
          file={file}
          onSaved={() => {
            void qc.invalidateQueries({ queryKey: ['csvSourceMapping', sourceId] })
          }}
        />
      ) : null}

      <SaveAsRuleModal
        open={saveAsRuleTarget !== null}
        onClose={() => setSaveAsRuleTarget(null)}
        defaultPattern={saveAsRuleTarget?.pattern ?? ''}
        categoryName={saveAsRuleTarget?.categoryName ?? ''}
        saving={saveRuleMut.isPending}
        onSave={async (pattern) => {
          if (!saveAsRuleTarget) return
          await saveRuleMut.mutateAsync({
            pattern,
            categoryId: saveAsRuleTarget.categoryId,
          })
        }}
      />
    </div>
  )
}

function MatchCell({
  row,
  onSaveAsRule,
}: {
  row: ImportPreviewRow
  onSaveAsRule: (categoryId: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  if (row.isDuplicate) return <span className="text-fg-muted">—</span>
  if (row.suggestedCategoryId) {
    return <Badge variant="positive">{t('imports.matchRule')}</Badge>
  }
  if (row.aiSuggestedCategoryId) {
    const pct = Math.round((row.aiConfidence ?? 0) * 100)
    return (
      <div className="flex items-center gap-1.5">
        <Badge variant="info">{t('imports.matchAi', { confidence: pct })}</Badge>
        <button
          type="button"
          onClick={() => onSaveAsRule(row.aiSuggestedCategoryId!)}
          className="text-wm-xs text-fg-muted underline-offset-2 hover:text-accent hover:underline"
          title={t('imports.saveAsRuleTooltip')}
        >
          {t('imports.saveAsRule')}
        </button>
      </div>
    )
  }
  return <span className="text-fg-muted">—</span>
}

function previewErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'isAxiosError' in err) {
    const ax = err as AxiosError<{ message?: string | string[] }>
    const m = ax.response?.data?.message
    if (Array.isArray(m)) return m.join(', ')
    if (typeof m === 'string') return m
  }
  if (err instanceof Error) return err.message
  return fallback
}
