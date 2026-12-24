import type {
  AiByokSource,
  FeatureFlag,
  AiCategorizationMode,
  CategorizationMatchType,
  CategoryType,
  ChartDateMode,
  ImportBatchFormat,
  RecurrenceEndMode,
  RecurrenceFrequency,
  SourceType,
  SubscriptionPlan,
  SubscriptionStatus,
  TransactionKind,
} from './enums'

export * from './enums'
export * from './money'

// Auth
export interface AuthTokens {
  accessToken: string
  refreshToken: string
}

export type AppLocale = 'en' | 'pt'

export interface AuthResponse extends AuthTokens {
  user: Pick<User, 'id' | 'email' | 'username' | 'createdAt' | 'preferredLocale'>
}

export interface RefreshTokenRequest {
  refreshToken: string
}

export interface LoginRequest {
  email: string
  password: string
}

export interface RegisterRequest {
  username: string
  email: string
  password: string
  /** Required when the server's registration mode is `invite`. */
  inviteCode?: string
}

/**
 * How a server accepts new accounts: `open` to anyone, `invite` with a
 * single-use code from the operator, `closed` to no one.
 */
export type RegistrationMode = 'open' | 'invite' | 'closed'

export interface RegistrationInfoResponse {
  mode: RegistrationMode
}

// User
export interface User {
  id: string
  email: string
  username: string
  preferredLocale: AppLocale
  /** Drives credit-card expense bucketing in reports/charts. */
  chartDateMode: ChartDateMode
  /** ISO timestamp when the user finished onboarding; null = show flow. */
  onboardedAt: string | null
  subscriptionStatus: SubscriptionStatus
  subscriptionPlan: SubscriptionPlan | null
  trialEndsAt: string | null
  /** 1..200 lifetime Founder slot; null when unassigned. */
  founderNumber: number | null
  /** AI suggestion preference; OFF unless user opts in. */
  aiCategorizationMode: AiCategorizationMode
  /**
   * Which own-credential source BYOK categorization uses; null = not chosen.
   * Only consulted when BOTH sources are available -- with one, it is used
   * without asking.
   */
  aiByokSource: AiByokSource | null
  /**
   * Hosted extras the server's operator granted this user. Enforced by the
   * server; read here only to hide what the user cannot use. Always empty on
   * a local profile.
   */
  featureFlags: FeatureFlag[]
  /**
   * True when a BYOK Anthropic key is stored **and still decrypts** under the
   * server's current encryption secret (the value itself never leaves the
   * server).
   *
   * Usability, not presence, because that is the question every reader is
   * really asking: it is the same one `AnthropicCategorizerService` answers
   * when the backend decides which credential runs. A key stops decrypting
   * when the secret rotates under it, and while this reported mere presence
   * the clients contradicted the backend about whether a second BYOK source
   * existed.
   */
  hasAiApiKey: boolean
  createdAt: string
  updatedAt: string
}

export interface UpdateUserMeRequest {
  preferredLocale?: AppLocale
  chartDateMode?: ChartDateMode
  aiCategorizationMode?: AiCategorizationMode
  /** A source to choose it, null to clear the choice, undefined to leave alone. */
  aiByokSource?: AiByokSource | null
  /** String to set/replace, null to clear, undefined to leave alone. */
  aiApiKey?: string | null
}

// Generic API wrappers
export interface ApiResponse<T> {
  data: T
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface ApiError {
  message: string
  statusCode: number
  error?: string
}

// Pagination query params
export interface PaginationParams {
  page?: number
  pageSize?: number
}

// Master data (aligned with Prisma enums)
export interface Source {
  id: string
  userId: string
  name: string
  type: SourceType
  /** Calendar day (1–31). Set only when type is CREDIT_CARD. */
  closingDay?: number | null
  /** Calendar day (1–31). Set only when type is CREDIT_CARD. */
  dueDay?: number | null
  /** Last stated balance, decimal string (may be negative). Null when unknown and on credit cards. */
  balance?: string | null
  /** yyyy-mm-dd the stated balance refers to. */
  balanceAsOf?: string | null
  createdAt: string
  updatedAt: string
}

export interface Category {
  id: string
  userId: string
  name: string
  type: CategoryType
  categoryKey?: string | null
  parentId?: string | null
  parent?: { id: string; name: string; categoryKey?: string | null } | null
  createdAt: string
  updatedAt: string
}

export interface Transaction {
  id: string
  userId: string
  sourceId: string | null
  categoryId: string | null
  importBatchId: string | null
  recurrenceId: string | null
  kind: TransactionKind
  amount: string
  description: string
  occurredAt: string
  fingerprint: string | null
  /** Set when source is a credit card; otherwise null. */
  billingCycleMonth?: number | null
  billingCycleYear?: number | null
  expectedDueDate?: string | null
  /** Credit card statement imports when parsed (e.g. Banrisul). */
  installmentCurrent?: number | null
  installmentTotal?: number | null
  /** Set when this row belongs to a credit card installment plan. */
  installmentPlanId?: string | null
  /** Generated future obligation; false once matched to a real statement import (reconciliation). */
  isProjected?: boolean
  /** True when the row comes from a statement import (including reconciled projections). */
  isConfirmedFromImport?: boolean
  /**
   * Set when this row is a leg of a transfer between the user's own sources
   * (card bill payment, PIX between own accounts). Reports leave such rows out
   * of income and expense.
   */
  transferId?: string | null
  createdAt: string
  updatedAt: string
}

// Transfers between the user's own sources
export interface Transfer {
  id: string
  /** Source the money left; null only if that source was deleted. */
  fromSourceId: string | null
  /** Source the money arrived in; null only if that source was deleted. */
  toSourceId: string | null
  /** One or two legs: the EXPENSE leg out of `fromSourceId`, the INCOME leg into `toSourceId`. */
  legs: Transaction[]
  createdAt: string
}

/**
 * Links existing transactions as a transfer. At least one leg is required;
 * a missing leg is named by its source instead (most card statements carry no
 * payment line, so a card bill payment is usually one EXPENSE leg plus the
 * card as `toSourceId`).
 */
export interface CreateTransferRequest {
  /** EXPENSE leg: the money leaving `fromSourceId`. */
  fromTransactionId?: string
  /** INCOME leg: the money arriving in `toSourceId`. */
  toTransactionId?: string
  /** Required when `fromTransactionId` is absent. */
  fromSourceId?: string
  /** Required when `toTransactionId` is absent. */
  toSourceId?: string
  /**
   * Card bill payments only: also record what the payment covers beyond the
   * purchases imported for the bill due on `dueDate` (fees, interest, foreign
   * purchases or rows the statement did not itemise) as one visible
   * adjustment line on that bill. Refused when the payment is not larger than
   * the imported purchases.
   */
  cardBillAdjustment?: {
    dueDate: string
    /** Stored as the adjustment row's description (client-localised). */
    description: string
  }
}

export type TransferSuggestionReason =
  /** An EXPENSE and an INCOME of the same amount on two own sources, days apart. */
  | 'MATCHING_LEGS'
  /** A debit whose amount equals a card bill's imported total, near its due date. */
  | 'CARD_BILL_TOTAL'
  /** A debit that reads like a card bill payment, near a card bill's due date. */
  | 'CARD_BILL_DESCRIPTION'

export interface TransferSuggestionCardBill {
  sourceId: string
  /** ISO date of the bill's payment due date. */
  dueDate: string
  /** Imported purchases minus refunds on that bill, excluding transfer legs. */
  purchasesTotal: string
  /** Payment minus `purchasesTotal`; positive means the payment covers more than was imported. */
  difference: string
}

export interface TransferSuggestion {
  reason: TransferSuggestionReason
  fromTransaction: Transaction | null
  toTransaction: Transaction | null
  fromSourceId: string
  toSourceId: string
  cardBill?: TransferSuggestionCardBill
}

export interface TransferSuggestionsResponse {
  items: TransferSuggestion[]
}

/** Marks transactions as "not a transfer" so suggestions stop proposing them. */
export interface DismissTransferSuggestionRequest {
  transactionIds: string[]
}

export interface Recurrence {
  id: string
  userId: string
  kind: TransactionKind
  amount: string
  description: string
  sourceId: string | null
  categoryId: string | null
  frequency: RecurrenceFrequency
  startDate: string
  endMode: RecurrenceEndMode
  endDate: string | null
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface MaterializeRequest {
  until: string
  recurrenceId?: string
}

export interface MaterializeResponse {
  created: number
}

// Imports (CSV / OFX / bank-specific PDF)
export type ImportParserWarningSeverity = 'info' | 'warning'

/**
 * Parser diagnostics for import preview (any bank-specific PDF/text parser).
 * Non-fatal: preview still returns parsed rows unless the file is unsupported.
 */
export interface ImportParserWarning {
  code: string
  message: string
  /** Single-line or short snippet (e.g. Banrisul transaction line). */
  rawLine?: string
  /** Multi-line source block (e.g. Cresol movement block). Prefer for display when set. */
  rawBlock?: string
  cardLast4?: string
  expectedTotal?: number
  actualTotal?: number
  delta?: number
  /** Defaults to `warning` when omitted (older clients). */
  severity?: ImportParserWarningSeverity
}

export interface ImportPreviewRow {
  occurredAt: string
  kind: TransactionKind
  amount: string
  description: string
  fingerprint: string
  isDuplicate: boolean
  /** Match from the deterministic rule pass (user + system rules). */
  suggestedCategoryId: string | null
  /** Optional Anthropic suggestion when the user has AI enabled and the rule pass missed. */
  aiSuggestedCategoryId?: string | null
  /** 0..1 confidence reported by the model alongside `aiSuggestedCategoryId`. */
  aiConfidence?: number
  /** Banrisul-style installment when parsed (current/total). */
  installmentCurrent?: number
  installmentTotal?: number
  /**
   * Bank sync only: the card bill this row belongs to, when the bank says so.
   * Overrides the batch-level `statementBilling` for this row.
   */
  statementBilling?: ImportStatementBilling
}

/**
 * Billing snapshot from an imported credit card statement (preview → commit).
 * `paymentDueDate` is the invoice due date from the file; `statementClosingDate` is optional (e.g. document date).
 */
export interface ImportStatementBilling {
  paymentDueDate: string
  statementClosingDate?: string
}

export interface ImportPreviewResponse {
  format: ImportBatchFormat
  fileName: string
  rows: ImportPreviewRow[]
  totalParsed: number
  duplicateCount: number
  newCount: number
  /**
   * When the source is a credit card and the parser extracted a due date from the statement.
   */
  statementBilling?: ImportStatementBilling
  /**
   * Bank-specific PDF parsers attach diagnostics here.
   * For `PDF_BANRISUL_CC` and `PDF_CRESOL_STATEMENT`, always present when applicable (may be empty).
   * Omitted for CSV/OFX.
   */
  parserWarnings?: ImportParserWarning[]
}

export interface CommitImportRow {
  occurredAt: string
  kind: TransactionKind
  amount: number
  description: string
  categoryId?: string
  installmentCurrent?: number
  installmentTotal?: number
  /** Echo of `ImportPreviewRow.statementBilling` (bank sync); CREDIT_CARD sources only. */
  statementBilling?: ImportStatementBilling
}

export interface CommitImportRequest {
  sourceId: string
  fileName: string
  format: ImportBatchFormat
  rows: CommitImportRow[]
  /** Echo from import preview when the statement included a due date; used only for CREDIT_CARD sources. */
  statementBilling?: ImportStatementBilling
}

export interface CommitImportResponse {
  importBatchId: string
  created: number
  skippedDuplicates: number
}

// Bank sync (Meu Pluggy)
export type PluggyAccountType = 'BANK' | 'CREDIT'

export interface PluggyAccountDto {
  id: string
  type: PluggyAccountType
  name: string
  currencyCode: string
  /** The WIMM source this account imports into; null until the user links one. */
  sourceId: string | null
}

export interface PluggyItemDto {
  id: string
  /** Pluggy's item id, as copied from the Meu Pluggy dashboard. */
  itemId: string
  connectorName: string | null
  /** Last status Pluggy reported (`UPDATED`, `LOGIN_ERROR`, ...). */
  status: string | null
  /** Last error code Pluggy reported, if any. */
  errorCode: string | null
  /** The yearly Meu Pluggy authorization expired; the user must renew it there. */
  authorizationExpired: boolean
  checkedAt: string | null
  accounts: PluggyAccountDto[]
}

export interface PluggyStatusResponse {
  /** Credentials are stored and still decrypt. */
  configured: boolean
  items: PluggyItemDto[]
}

export interface SavePluggyCredentialsRequest {
  clientId: string
  clientSecret: string
}

export interface AddPluggyItemRequest {
  itemId: string
}

export interface LinkPluggyAccountRequest {
  sourceId: string | null
}

export interface PluggySyncPreviewRequest {
  sourceId: string
  /** yyyy-mm-dd; defaults to 90 days ago. */
  dateFrom?: string
}

/** One purchase (or refund) on a card bill that has not closed yet. */
export interface OpenCardBillItem {
  /** yyyy-mm-dd */
  date: string
  description: string
  /** Absolute amount in the account currency, 2 decimals. */
  amount: string
  /** EXPENSE for a purchase, INCOME for a refund / cashback (subtracted from the total). */
  kind: TransactionKind
  installmentCurrent?: number
  installmentTotal?: number
}

/**
 * The running bill of a linked card, computed on request from the bank's
 * pending rows. Provisional until the bill closes; never stored.
 */
export interface OpenCardBill {
  sourceId: string
  sourceName: string
  connectorName: string | null
  /** yyyy-mm-dd, estimated. */
  closingDate: string
  /** yyyy-mm-dd, estimated. */
  dueDate: string
  /** Where the dates come from: the bank's last closed bill, or the card's closing/due days. */
  datesFrom: 'LAST_BILL' | 'SOURCE_SETTINGS'
  /** Purchases minus refunds, 2 decimals (may be negative). */
  total: string
  items: OpenCardBillItem[]
  warnings: ImportParserWarning[]
}

/** A linked card whose open bill could not be read. */
export interface OpenCardBillError {
  sourceId: string
  sourceName: string
  message: string
  authorizationExpired: boolean
}

export interface OpenCardBillsResponse {
  /** Meu Pluggy credentials are stored and usable. */
  configured: boolean
  bills: OpenCardBill[]
  errors: OpenCardBillError[]
}

/** An account (never a card) in the forecast. */
export interface ForecastAccount {
  sourceId: string
  name: string
  /** Balance now: the stated one plus what was recorded since. Null when never stated. */
  balance: string | null
  /** yyyy-mm-dd of the last stated balance. */
  balanceAsOf: string | null
}

export interface ForecastBillItem {
  /** yyyy-mm-dd */
  date: string
  description: string
  amount: string
  /** EXPENSE for a purchase, INCOME for a refund. */
  kind: TransactionKind
  installmentCurrent: number | null
  installmentTotal: number | null
  /** Not on the card yet: a recurring charge due before the bill closes. */
  expected: boolean
  /** The purchase being simulated; it is not recorded anywhere. */
  simulated?: boolean
}

/** A card bill that today's money already owes. */
export interface ForecastBill {
  sourceId: string
  sourceName: string
  /** yyyy-mm-dd */
  closingDate: string
  /** yyyy-mm-dd */
  dueDate: string
  /** OVERDUE: due since the balance was stated, with no payment recorded. */
  status: 'OPEN' | 'CLOSED' | 'OVERDUE'
  /** Purchases minus refunds. */
  total: string
  /** Payments to the card recorded after the bill closed. */
  paid: string
  /** What still has to leave the account. */
  remaining: string
  items: ForecastBillItem[]
}

export interface ForecastEvent {
  /** yyyy-mm-dd */
  date: string
  type: 'INCOME' | 'EXPENSE' | 'BILL'
  /** The card's name for a bill. */
  description: string
  amount: string
  sourceId: string | null
  /** What the accounts hold right after it; null without a balance. */
  balanceAfter: string | null
  /** The purchase being simulated; it is not recorded anywhere. */
  simulated?: boolean
}

export interface ForecastResponse {
  /** yyyy-mm-dd */
  today: string
  accounts: ForecastAccount[]
  /** Sum of the accounts with a stated balance; null when there is none. */
  balance: string | null
  /** balance - billsTotal - commitmentsTotal; null without a balance. May be negative. */
  free: string | null
  /** `free` spread over the days until `until`; zero when `free` is negative. */
  freePerDay: string | null
  /** yyyy-mm-dd: the next income, or the end of the month when none is expected. */
  until: string
  nextIncome: ForecastEvent | null
  /** Bills holding purchases already made. */
  bills: ForecastBill[]
  billsTotal: string
  /** Account expenses expected before `until`. */
  commitments: ForecastEvent[]
  commitmentsTotal: string
  /** Installments and recurring charges on bills after the current ones. */
  laterBillsTotal: string
  /** Everything expected on the accounts until `horizonEnd`, by date. */
  events: ForecastEvent[]
  /** yyyy-mm-dd: end of next month. */
  horizonEnd: string
  /** End-of-day balance of the weeks before today, from what is recorded; empty without a balance. */
  history: Array<{ date: string; balance: string }>
  /** End-of-day balance from today to `horizonEnd`; empty without a balance. */
  series: Array<{ date: string; balance: string }>
  lowest: { date: string; balance: string } | null
  /** First day the balance goes below zero, if any. */
  firstNegativeDate: string | null
}

/**
 * NO: the accounts go below zero counting only what is certain.
 * TIGHT: they do once everyday spending goes on as usual.
 * DEPENDS_ON_INCOME: it takes money that has not arrived yet.
 * UNKNOWN: the paying account, or every account, has no stated balance.
 */
export type SimulationVerdict = 'YES' | 'DEPENDS_ON_INCOME' | 'TIGHT' | 'NO' | 'UNKNOWN'

export interface ForecastSimulationResponse {
  verdict: SimulationVerdict
  /** When the money leaves the accounts, one entry per installment. */
  payments: Array<{ date: string; amount: string }>
  /** Day behind a NO or TIGHT verdict, else null. */
  negativeDate: string | null
  /** The same day without the purchase; equal when the purchase is not the cause. */
  negativeDateWithout: string | null
  /** Usual monthly spending besides recurrences and installments; null without history. */
  everydayPerMonth: string | null
  /** The forecast as it would be with the purchase. */
  forecast: ForecastResponse
}

export interface ReportSummaryResponse {
  income: string
  expense: string
  net: string
}

export interface CategoryReportRow {
  categoryId: string | null
  categoryKey?: string | null
  name: string
  kind: TransactionKind
  total: string
}

export interface ReportByCategoryResponse {
  items: CategoryReportRow[]
}

export interface MonthlyReportMonth {
  month: number
  label: string
  income: string
  expense: string
  net: string
}

export interface ReportMonthlyResponse {
  year: number
  months: MonthlyReportMonth[]
}

export interface ReportFutureCommitmentsCardRow {
  sourceId: string
  sourceName: string
  total: string
}

export interface ReportFutureCommitmentsResponse {
  year: number
  month: number
  recurringExpenseTotal: string
  recurringIncomeTotal: string
  cardInstallmentsTotal: string
  totalCommittedExpense: string
  cardBySource: ReportFutureCommitmentsCardRow[]
}

export interface CategorizationRule {
  id: string
  userId: string
  priority: number
  matchType: CategorizationMatchType
  pattern: string
  categoryId: string
  active: boolean
  createdAt: string
  updatedAt: string
  category: Category
}

export {
  groupSourcesForImportSelect,
  type SourceForImportGrouping,
  type SourceTypeForImport,
  type SourcesGroupedForImportSelect,
} from './group-sources-for-import'

export {
  BillingCycleInputError,
  calculateCreditCardBillingCycleContext,
  type CreditCardBillingCycleContext,
} from './credit-card-billing-cycle'
