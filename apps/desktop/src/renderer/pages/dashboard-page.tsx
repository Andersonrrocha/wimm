import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { useCallback, useMemo, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router-dom";
import type {
  CategoryReportRow,
  PaginatedResponse,
  ReportByCategoryResponse,
  ReportFutureCommitmentsResponse,
  ReportMonthlyResponse,
  ReportSummaryResponse,
  Transaction,
} from "@wimm/shared";
import { Plus } from "lucide-react";
import {
  CATEGORY_COLORS,
  CategoryRing,
  CumulativeChart,
  EXPENSE_COLOR,
  formatMoney,
  formatPercent,
  INCOME_COLOR,
  MonthlyChart,
  type MonthPoint,
  NET_COLOR,
} from "../components/dashboard-charts";
import { ForecastLine } from "../components/forecast/forecast-line";
import { OpenCardBillsPanel } from "../components/open-card-bills-panel";
import { useAuth } from "../context/auth-context";
import { apiClient } from "../lib/api-client";
import { reportCategoryDisplayName } from "../lib/category-label";
import type { QuickAddTab } from "../components/quick-add-modal";
import { DateRangePicker } from "../components/ui/date-range-picker";
import { Select } from "../components/ui/select";
import { Button } from "../components/ui/button";
import { Chip } from "../components/ui/chip";
import { KpiCard } from "../components/ui/kpi-card";
import { WhenSeen } from "../components/ui/when-seen";
import { useEntranceDelay } from "../glass/motion";
import { dateFnsLocaleForLang } from "../lib/date-fns-locale";
import { formatTransactionDescriptionForDisplay } from "../lib/format-transaction-description";
import { computeRange, formatShortDate, type RangePreset } from "../lib/dates";

const YEAR_NOW = new Date().getFullYear();
const yearOptions = Array.from({ length: 7 }, (_, i) => YEAR_NOW - 5 + i).map(
  (y) => ({ value: String(y), label: String(y) }),
);

type OutletCtx = {
  openQuickAdd: (tab?: QuickAddTab) => void;
};

type PresetId = RangePreset | "custom";

type Range = { from: string; to: string; preset: PresetId };

function computePreset(preset: RangePreset): Range {
  const r = computeRange(preset);
  return { ...r, preset };
}

export function DashboardPage(): JSX.Element {
  const { t, i18n } = useTranslation();
  const dfLocale = useMemo(
    () => dateFnsLocaleForLang(i18n.language),
    [i18n.language],
  );
  const { state } = useAuth();
  const user = state.status === "authenticated" ? state.user : null;
  const { openQuickAdd } = useOutletContext<OutletCtx>();

  const [range, setRange] = useState<Range>(() => computePreset("mtd"));
  const [trendYear, setTrendYear] = useState(() => new Date().getFullYear());
  const forecastMonthOptions = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const mo = now.getMonth();
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(y, mo + i + 1, 15);
      const yy = d.getFullYear();
      const mm = d.getMonth() + 1;
      return {
        value: `${yy}-${mm}`,
        year: yy,
        month: mm,
        label: format(d, "LLLL yyyy", { locale: dfLocale }),
      };
    });
  }, [dfLocale]);
  const [forecastKey, setForecastKey] = useState<string | null>(null);
  const selectedForecast = useMemo(() => {
    const key = forecastKey ?? forecastMonthOptions[0]?.value ?? "";
    return (
      forecastMonthOptions.find((o) => o.value === key) ??
      forecastMonthOptions[0] ?? { year: 0, month: 0, value: "", label: "" }
    );
  }, [forecastKey, forecastMonthOptions]);

  const params = useMemo(
    () => ({ from: range.from, to: range.to }),
    [range.from, range.to],
  );

  const { data: summary, isLoading: loadingSummary } = useQuery({
    queryKey: ["reports", "summary", params],
    queryFn: async () => {
      const { data } = await apiClient.get<ReportSummaryResponse>(
        "/reports/summary",
        { params },
      );
      return data;
    },
  });

  const { data: byCategory, isLoading: loadingByCat } = useQuery({
    queryKey: ["reports", "by-category", params],
    queryFn: async () => {
      const { data } = await apiClient.get<ReportByCategoryResponse>(
        "/reports/by-category",
        { params },
      );
      return data;
    },
  });

  const { data: monthly, isLoading: loadingMonthly } = useQuery({
    queryKey: ["reports", "monthly", trendYear],
    queryFn: async () => {
      const { data } = await apiClient.get<ReportMonthlyResponse>(
        "/reports/monthly",
        { params: { year: trendYear } },
      );
      return data;
    },
  });

  const fcParams = useMemo(
    () => ({ year: selectedForecast.year, month: selectedForecast.month }),
    [selectedForecast.month, selectedForecast.year],
  );

  const { data: futureCommitments, isLoading: loadingFutureCommitments } =
    useQuery({
      queryKey: ["reports", "future-commitments", fcParams],
      queryFn: async () => {
        const { data } = await apiClient.get<ReportFutureCommitmentsResponse>(
          "/reports/future-commitments",
          { params: fcParams },
        );
        return data;
      },
      enabled: selectedForecast.year > 0 && selectedForecast.month > 0,
    });

  const { data: recentList, isLoading: loadingRecent } = useQuery({
    queryKey: ["transactions", "recent", params],
    queryFn: async () => {
      const { data } = await apiClient.get<PaginatedResponse<Transaction>>(
        "/transactions",
        { params: { ...params, page: 1, pageSize: 6 } },
      );
      return data;
    },
  });

  const expensesInRange = useMemo(
    () => (byCategory?.items ?? []).filter((r) => r.kind === "EXPENSE"),
    [byCategory],
  );

  const donutData = useMemo(() => {
    if (expensesInRange.length === 0) return [];
    const sorted = [...expensesInRange].sort(
      (a, b) => Number.parseFloat(b.total) - Number.parseFloat(a.total),
    );
    const top = sorted.slice(0, 5);
    const tail = sorted.slice(5);
    const base = top.map((r) => ({
      name: reportCategoryDisplayName(r, t),
      value: Number.parseFloat(r.total),
    }));
    if (tail.length === 0) return base;
    const otherTotal = tail.reduce((s, r) => s + Number.parseFloat(r.total), 0);
    return [
      ...base,
      {
        name: t("dashboard.donutOther", { count: tail.length }),
        value: otherTotal,
      },
    ];
  }, [expensesInRange, t]);

  const donutTotal = donutData.reduce((sum, d) => sum + d.value, 0);

  const topCategories = useMemo(() => {
    return [...expensesInRange]
      .sort((a, b) => Number.parseFloat(b.total) - Number.parseFloat(a.total))
      .slice(0, 6);
  }, [expensesInRange]);

  const topCategoriesMax = useMemo(() => {
    if (topCategories.length === 0) return 0;
    return Math.max(...topCategories.map((r) => Number.parseFloat(r.total)), 0);
  }, [topCategories]);

  const monthlyData = useMemo(() => {
    return (monthly?.months ?? []).map((m) => ({
      label: format(new Date(trendYear, m.month - 1, 15), "LLL", {
        locale: dfLocale,
      }),
      income: Number.parseFloat(m.income),
      expense: Number.parseFloat(m.expense),
      net: Number.parseFloat(m.net),
    }));
  }, [monthly, trendYear, dfLocale]);

  const cumulativeYear = useMemo(() => {
    let acc = 0;
    return monthlyData.map((m) => {
      acc += m.net;
      return { label: m.label, cumulative: acc };
    });
  }, [monthlyData]);

  // Only this year has a "so far"; the months ahead are still zero.
  const monthsSoFar =
    trendYear === YEAR_NOW ? monthlyData.slice(0, new Date().getMonth() + 1) : [];
  const trendOf = (
    pick: (m: MonthPoint) => number,
    color: string,
  ): { values: number[]; label: string; color: string } => ({
    values: monthsSoFar.map(pick),
    label: t("dashboard.kpi.trend", { year: trendYear }),
    color,
  });

  const summaryIncome = Number.parseFloat(summary?.income ?? "0");
  const summaryExpense = Number.parseFloat(summary?.expense ?? "0");
  const summaryNet = Number.parseFloat(summary?.net ?? "0");
  const savingsRate =
    summaryIncome > 0 ? (summaryNet / summaryIncome) * 100 : null;

  const presetLabel = useCallback(
    (id: PresetId): string =>
      id === "mtd"
        ? t("dashboard.range.mtd")
        : id === "last30"
          ? t("dashboard.range.last30")
          : id === "ytd"
            ? t("dashboard.range.ytd")
            : t("dashboard.range.custom"),
    [t],
  );

  const applyPreset = (id: Exclude<PresetId, "custom">): void => {
    setRange(computePreset(id));
  };

  const updateRange = (patch: Partial<Range>): void => {
    setRange((r) => ({ ...r, ...patch, preset: "custom" }));
  };

  return (
    <div style={styles.wrap}>
      <header style={styles.pageHeader}>
        <div className="wm-on-scene">
          <div style={styles.pageEyebrow}>
            {user
              ? t("dashboard.welcomeWithName", { name: user.username })
              : t("dashboard.welcomeBack")}
          </div>
          <h1 style={styles.h1}>{t("dashboard.overview")}</h1>
          <p style={styles.sub}>
            {presetLabel(range.preset)} ·{" "}
            {formatShortDate(range.from, dfLocale)} →{" "}
            {formatShortDate(range.to, dfLocale)}
          </p>
        </div>

        <div style={styles.controls}>
          <div
            role="group"
            aria-label={t("dashboard.quickRangeAria")}
            style={styles.chipsRow}
          >
            {(["mtd", "last30", "ytd"] as const).map((p) => (
              <Chip
                key={p}
                active={range.preset === p}
                onClick={() => applyPreset(p)}
              >
                {presetLabel(p)}
              </Chip>
            ))}
          </div>
          <div style={styles.rangeInputs}>
            <DateRangePicker
              from={range.from}
              to={range.to}
              onChange={({ from, to }) => updateRange({ from, to })}
              minWidth={260}
            />
          </div>
        </div>
      </header>

      <section style={styles.kpiGrid}>
        <KpiCard
          id="income"
          label={t("dashboard.kpi.income")}
          value={loadingSummary ? null : summaryIncome}
          format={formatMoney}
          tone="positive"
          hint={t("dashboard.kpi.incomeHint")}
          trend={trendOf((m) => m.income, "var(--wm-positive)")}
        />
        <KpiCard
          id="expense"
          label={t("dashboard.kpi.expense")}
          value={loadingSummary ? null : summaryExpense}
          format={formatMoney}
          tone="negative"
          hint={t("dashboard.kpi.expenseHint")}
          trend={trendOf((m) => m.expense, "var(--wm-negative)")}
        />
        <KpiCard
          id="net"
          label={t("dashboard.kpi.net")}
          value={loadingSummary ? null : summaryNet}
          format={formatMoney}
          tone={summaryNet >= 0 ? "positive" : "negative"}
          hint={
            summaryNet >= 0
              ? t("dashboard.kpi.netHintPositive")
              : t("dashboard.kpi.netHintNegative")
          }
          trend={trendOf((m) => m.net, "var(--wm-text)")}
        />
        <KpiCard
          id="savings"
          label={t("dashboard.kpi.savingsRate")}
          value={loadingSummary ? null : savingsRate}
          format={formatPercent}
          tone={savingsRate !== null && savingsRate < 0 ? "negative" : "default"}
          hint={
            savingsRate == null
              ? t("dashboard.kpi.savingsNoIncome")
              : t("dashboard.kpi.savingsHint")
          }
        />
      </section>

      <ForecastLine />

      <section>
        <Panel
          title={t("dashboard.commitments.title")}
          subtitle={t("dashboard.commitments.subtitle")}
          action={
            <Select
              value={
                forecastKey ??
                forecastMonthOptions[0]?.value ??
                selectedForecast.value
              }
              onChange={(v) => setForecastKey(v)}
              options={forecastMonthOptions.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
              minWidth={168}
              ariaLabel={t("dashboard.commitments.monthAria")}
            />
          }
        >
          {loadingFutureCommitments ? (
            <Empty label={t("common.loading")} />
          ) : (
            <div>
              <div style={styles.commitmentsStats}>
                <div style={styles.commitmentStat}>
                  <div style={styles.commitmentStatLabel}>
                    {t("dashboard.commitments.recurringExpense")}
                  </div>
                  <div
                    className="wm-num"
                    style={{
                      ...styles.commitmentStatValue,
                      color: amountColor(futureCommitments?.recurringExpenseTotal, "negative"),
                    }}
                  >
                    {formatMoney(
                      futureCommitments?.recurringExpenseTotal ?? "0",
                    )}
                  </div>
                </div>
                <div style={styles.commitmentStat}>
                  <div style={styles.commitmentStatLabel}>
                    {t("dashboard.commitments.cardInstallments")}
                  </div>
                  <div
                    className="wm-num"
                    style={{
                      ...styles.commitmentStatValue,
                      color: amountColor(futureCommitments?.cardInstallmentsTotal, "negative"),
                    }}
                  >
                    {formatMoney(
                      futureCommitments?.cardInstallmentsTotal ?? "0",
                    )}
                  </div>
                </div>
                <div style={styles.commitmentStat}>
                  <div style={styles.commitmentStatLabel}>
                    {t("dashboard.commitments.totalExpense")}
                  </div>
                  <div
                    className="wm-num"
                    style={{
                      ...styles.commitmentStatValue,
                      color: "var(--wm-text)",
                    }}
                  >
                    {formatMoney(
                      futureCommitments?.totalCommittedExpense ?? "0",
                    )}
                  </div>
                </div>
                <div style={styles.commitmentStat}>
                  <div style={styles.commitmentStatLabel}>
                    {t("dashboard.commitments.recurringIncome")}
                  </div>
                  <div
                    className="wm-num"
                    style={{
                      ...styles.commitmentStatValue,
                      color: amountColor(futureCommitments?.recurringIncomeTotal, "positive"),
                    }}
                  >
                    {formatMoney(
                      futureCommitments?.recurringIncomeTotal ?? "0",
                    )}
                  </div>
                </div>
              </div>
              {futureCommitments &&
              futureCommitments.cardBySource.length > 0 ? (
                <div style={{ marginTop: 16 }}>
                  <div
                    style={{
                      ...styles.commitmentStatLabel,
                      marginBottom: 8,
                    }}
                  >
                    {t("dashboard.commitments.byCard")}
                  </div>
                  <ul style={styles.commitmentCardList}>
                    {futureCommitments.cardBySource.map((row) => (
                      <li key={row.sourceId} style={styles.commitmentCardRow}>
                        <span style={styles.commitmentCardName}>
                          {row.sourceName}
                        </span>
                        <span
                          className="wm-num"
                          style={styles.commitmentCardAmount}
                        >
                          {formatMoney(row.total)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {futureCommitments &&
              Number.parseFloat(
                futureCommitments.totalCommittedExpense,
              ) === 0 &&
              Number.parseFloat(futureCommitments.recurringIncomeTotal) ===
                0 ? (
                <p style={styles.commitmentsEmptyHint}>
                  {t("dashboard.commitments.none")}
                </p>
              ) : null}
            </div>
          )}
        </Panel>
      </section>

      <section style={styles.gridTwoThirds}>
        <Panel
          title={t("dashboard.monthlyPerformance")}
          subtitle={t("dashboard.monthlyPerformanceSub")}
          action={
            <div style={styles.yearLabel}>
              <span>{t("dashboard.year")}</span>
              <Select
                value={String(trendYear)}
                onChange={(v) => setTrendYear(Number.parseInt(v, 10))}
                options={yearOptions}
                minWidth={100}
                ariaLabel={t("dashboard.trendYearAria")}
              />
            </div>
          }
        >
          {loadingMonthly ? (
            <Empty label={t("common.loading")} />
          ) : (
            <WhenSeen height={280} grow>
              <MonthlyChart data={monthlyData} />
            </WhenSeen>
          )}
          <LegendRow>
            <LegendSwatch
              color={INCOME_COLOR}
              label={t("dashboard.chart.income")}
            />
            <LegendSwatch
              color={EXPENSE_COLOR}
              label={t("dashboard.chart.expense")}
            />
            <LegendSwatch
              color={NET_COLOR}
              label={t("dashboard.chart.net")}
              shape="line"
            />
          </LegendRow>
        </Panel>

        <Panel
          title={t("dashboard.whereMoneyGoes")}
          subtitle={t("dashboard.whereMoneyGoesSub", {
            count: donutData.length,
          })}
        >
          {loadingByCat ? (
            <Empty label={t("common.loading")} />
          ) : donutData.length === 0 ? (
            <Empty label={t("dashboard.noExpenseData")} />
          ) : (
            <div style={styles.donutLayout}>
              <div style={styles.donutRing}>
                <WhenSeen height={184}>
                  <CategoryRing data={donutData} />
                </WhenSeen>
                <div style={styles.donutTotal}>
                  <span className="wm-num" style={styles.donutTotalValue}>
                    {formatMoney(donutTotal)}
                  </span>
                  <span className="text-wm-xs text-fg-muted">
                    {t("dashboard.kpi.expense")}
                  </span>
                </div>
              </div>
              <ul style={styles.donutLegend}>
                {donutData.map((d, idx) => {
                  const pct =
                    donutTotal > 0 ? (d.value / donutTotal) * 100 : 0;
                  return (
                    <li key={d.name} style={styles.donutLegendItem}>
                      <span
                        style={{
                          ...styles.donutDot,
                          background: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
                        }}
                      />
                      <span style={styles.donutLegendName} title={d.name}>
                        {d.name}
                      </span>
                      <span className="wm-num" style={styles.donutLegendValue}>
                        {formatMoney(d.value)}{" "}
                        <span style={styles.donutLegendPct}>
                          {formatPercent(pct)}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </Panel>
      </section>

      <section style={styles.gridHalves}>
        <Panel
          title={t("dashboard.recentActivity")}
          subtitle={t("dashboard.recentActivitySub")}
          action={
            <Button
              variant="subtle"
              onClick={() => openQuickAdd("transaction")}
            >
              <Plus
                className="size-3.5 shrink-0"
                strokeWidth={2.25}
                aria-hidden
              />
              {t("dashboard.newShort")}
            </Button>
          }
        >
          {loadingRecent ? (
            <Empty label={t("common.loading")} />
          ) : !recentList || recentList.items.length === 0 ? (
            <Empty
              label={t("dashboard.noTransactionsRange")}
              action={
                <Button
                  variant="primary"
                  onClick={() => openQuickAdd("transaction")}
                >
                  {t("dashboard.addYourFirst")}
                </Button>
              }
            />
          ) : (
            <ul style={styles.txList}>
              {recentList.items.map((tx) => (
                <TxRow key={tx.id} tx={tx} />
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title={t("dashboard.topSpending")}
          subtitle={t("dashboard.topSpendingSub")}
        >
          {loadingByCat ? (
            <Empty label={t("common.loading")} />
          ) : topCategories.length === 0 ? (
            <Empty label={t("dashboard.noExpenseCategories")} />
          ) : (
            <ul style={styles.topList}>
              {topCategories.map((cat, idx) => (
                <TopCategoryRow
                  key={`${cat.categoryId ?? "none"}-${idx}`}
                  index={idx}
                  row={cat}
                  color={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]}
                  max={topCategoriesMax}
                  label={reportCategoryDisplayName(cat, t)}
                />
              ))}
            </ul>
          )}
        </Panel>
      </section>

      <OpenCardBillsPanel />

      <section>
        <Panel
          title={t("dashboard.cumulativeNet")}
          subtitle={t("dashboard.cumulativeNetSub", { year: trendYear })}
        >
          {loadingMonthly ? (
            <Empty label={t("common.loading")} />
          ) : (
            <WhenSeen height={200}>
              <CumulativeChart data={cumulativeYear} />
            </WhenSeen>
          )}
        </Panel>
      </section>
    </div>
  );
}

function Panel({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section data-glass style={styles.panel}>
      <header style={styles.panelHeader}>
        <div style={{ minWidth: 0 }}>
          <h2 style={styles.panelTitle}>{title}</h2>
          {subtitle ? <p style={styles.panelSubtitle}>{subtitle}</p> : null}
        </div>
        {action ? <div style={{ flexShrink: 0 }}>{action}</div> : null}
      </header>
      <div style={styles.panelBody}>{children}</div>
    </section>
  );
}

function Empty({
  label,
  action,
}: {
  label: string;
  action?: React.ReactNode;
}): JSX.Element {
  return (
    <div style={styles.empty}>
      <span style={{ color: "var(--wm-text-muted)" }}>{label}</span>
      {action}
    </div>
  );
}

function LegendRow({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div style={styles.legendRow} role="list">
      {children}
    </div>
  );
}

function LegendSwatch({
  color,
  label,
  shape = "dot",
}: {
  color: string;
  label: string;
  shape?: "dot" | "line";
}): JSX.Element {
  return (
    <span style={styles.legendItem} role="listitem">
      <span
        style={{
          background: shape === "dot" ? color : undefined,
          border: shape === "line" ? `2px solid ${color}` : undefined,
          width: shape === "dot" ? 10 : 14,
          height: shape === "dot" ? 10 : 0,
          borderRadius: shape === "dot" ? 3 : 0,
          display: "inline-block",
        }}
      />
      <span>{label}</span>
    </span>
  );
}

function TxRow({ tx }: { tx: Transaction }): JSX.Element {
  const { t, i18n } = useTranslation();
  const dfLocale = useMemo(
    () => dateFnsLocaleForLang(i18n.language),
    [i18n.language],
  );
  const isIncome = tx.kind === "INCOME";
  return (
    <li style={styles.txRow}>
      <div
        style={{
          ...styles.txIcon,
          color: isIncome ? "var(--wm-positive)" : "var(--wm-negative)",
          background: isIncome
            ? "var(--wm-positive-soft)"
            : "var(--wm-negative-soft)",
        }}
        aria-hidden
      >
        {isIncome ? "↑" : "↓"}
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={styles.txDesc}>
          {formatTransactionDescriptionForDisplay(
            tx.description,
            tx.isProjected,
            t,
          )}
        </div>
        <div style={styles.txMeta}>
          {formatShortDate(tx.occurredAt, dfLocale)} ·{" "}
          {tx.transferId
            ? t("transfers.badge")
            : tx.kind === "INCOME"
              ? t("transactions.kindIncome")
              : t("transactions.kindExpense")}
        </div>
      </div>
      <span
        className="wm-num"
        style={{
          ...styles.txAmount,
          color: isIncome ? "var(--wm-positive)" : "var(--wm-text)",
        }}
      >
        {isIncome ? "+" : "−"} {formatMoney(tx.amount)}
      </span>
    </li>
  );
}

function TopCategoryRow({
  row,
  max,
  color,
  label,
  index,
}: {
  row: CategoryReportRow;
  max: number;
  color: string;
  label: string;
  index: number;
}): JSX.Element {
  const delay = useEntranceDelay() + 120 + index * 45;
  const value = Number.parseFloat(row.total);
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <li style={styles.topRow}>
      <div style={styles.topRowHead}>
        <span style={{ ...styles.topRowDot, background: color }} aria-hidden />
        <span style={styles.topRowName} title={label}>
          {label}
        </span>
        <span className="wm-num" style={styles.topRowValue}>
          {formatMoney(row.total)}
        </span>
      </div>
      <div style={styles.topRowBar} aria-hidden>
        <span
          className="wm-meter"
          style={{
            ...styles.topRowBarFill,
            animationDelay: `${delay}ms`,
            width: `${pct}%`,
            background: color,
          }}
        />
      </div>
    </li>
  );
}

/** Zero is neither good nor bad news. */
function amountColor(amount: string | undefined, tone: "positive" | "negative"): string {
  return Number(amount ?? 0) === 0 ? "var(--wm-text)" : `var(--wm-${tone})`;
}

const styles: Record<string, CSSProperties> = {
  wrap: {
    display: "flex",
    flexDirection: "column",
    gap: 14,
    maxWidth: 1400,
    margin: "0 auto",
  },
  pageHeader: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 16,
    flexWrap: "wrap",
  },
  pageEyebrow: {
    fontSize: "var(--wm-fs-sm)",
    color: "var(--wm-text)",
    marginBottom: 2,
  },
  h1: {
    fontSize: "var(--wm-fs-3xl)",
    letterSpacing: "-0.02em",
    margin: 0,
    fontWeight: 600,
  },
  sub: {
    color: "var(--wm-text)",
    fontSize: "var(--wm-fs-sm)",
    marginTop: 4,
  },
  controls: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: 10,
  },
  chipsRow: {
    display: "flex",
    gap: 2,
    padding: 3,
    borderRadius: "var(--wm-radius-pill)",
    background: "var(--wm-glass)",
    boxShadow: "var(--wm-glass-rim)",
    backdropFilter: "var(--wm-glass-blur)",
  },
  rangeInputs: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  dash: {
    color: "var(--wm-text-soft)",
    fontSize: "var(--wm-fs-sm)",
  },
  kpiGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
    gap: 14,
  },
  commitmentsStats: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(148px, 1fr))",
    gap: 12,
  },
  commitmentStat: {
    padding: "12px 14px",
    borderRadius: "var(--wm-radius-md)",
    background: "var(--wm-well)",
  },
  commitmentStatLabel: {
    fontSize: "var(--wm-fs-xs)",
    color: "var(--wm-text-muted)",
    marginBottom: 6,
  },
  commitmentStatValue: {
    fontSize: "1.15rem",
    fontWeight: 600,
    letterSpacing: "-0.02em",
  },
  commitmentCardList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
  },
  commitmentCardRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: "8px 0",
    borderBottom: "1px solid var(--wm-border-soft)",
    fontSize: "var(--wm-fs-sm)",
  },
  commitmentCardName: {
    color: "var(--wm-text)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  commitmentCardAmount: {
    color: "var(--wm-text)",
    fontWeight: 600,
    flexShrink: 0,
  },
  commitmentsEmptyHint: {
    marginTop: 12,
    fontSize: "var(--wm-fs-sm)",
    color: "var(--wm-text-muted)",
  },
  gridTwoThirds: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1.55fr) minmax(0, 1fr)",
    gap: 14,
  },
  gridHalves: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
    gap: 14,
  },
  panel: {
    padding: 18,
    display: "flex",
    flexDirection: "column",
    gap: 14,
    minHeight: 0,
  },
  panelBody: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
  },
  panelHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  panelTitle: {
    fontSize: "var(--wm-fs-lg)",
    fontWeight: 600,
    letterSpacing: "-0.01em",
  },
  panelSubtitle: {
    fontSize: "var(--wm-fs-xs)",
    color: "var(--wm-text-muted)",
    marginTop: 2,
  },
  empty: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 12,
    padding: "24px 4px",
    color: "var(--wm-text-muted)",
  },
  legendRow: {
    display: "flex",
    gap: 16,
    alignItems: "center",
    flexWrap: "wrap",
  },
  legendItem: {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    fontSize: "var(--wm-fs-xs)",
    color: "var(--wm-text-muted)",
  },
  yearLabel: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: "var(--wm-fs-xs)",
    color: "var(--wm-text-muted)",
  },
  donutLayout: {
    display: "flex",
    gap: 16,
    flexWrap: "wrap",
    alignItems: "center",
  },
  donutRing: {
    position: "relative",
    flex: "1 1 184px",
  },
  donutTotal: {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  },
  donutTotalValue: {
    fontSize: "var(--wm-fs-lg)",
    fontWeight: 600,
  },
  donutLegend: {
    flex: "1 1 200px",
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  donutLegendItem: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "4px 0",
    fontSize: "var(--wm-fs-sm)",
  },
  donutDot: {
    width: 10,
    height: 10,
    borderRadius: 3,
    display: "inline-block",
  },
  donutLegendName: {
    flex: 1,
    color: "var(--wm-text)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  donutLegendValue: {
    color: "var(--wm-text)",
    display: "flex",
    alignItems: "baseline",
    gap: 6,
  },
  donutLegendPct: {
    color: "var(--wm-text-muted)",
    fontSize: "var(--wm-fs-xs)",
  },
  txList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
  },
  txRow: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "10px 0",
    borderBottom: "1px solid var(--wm-border-soft)",
  },
  txIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 14,
    fontWeight: 700,
    flexShrink: 0,
  },
  txDesc: {
    color: "var(--wm-text)",
    fontSize: "var(--wm-fs-md)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  txMeta: {
    color: "var(--wm-text-muted)",
    fontSize: "var(--wm-fs-xs)",
    marginTop: 1,
  },
  txAmount: {
    fontSize: "var(--wm-fs-md)",
    fontWeight: 600,
    whiteSpace: "nowrap",
  },
  topList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: 14,
  },
  topRow: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  topRowHead: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: "var(--wm-fs-sm)",
  },
  topRowDot: {
    width: 8,
    height: 8,
    borderRadius: 2,
    flexShrink: 0,
  },
  topRowName: {
    flex: 1,
    color: "var(--wm-text)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  topRowValue: {
    color: "var(--wm-text-muted)",
  },
  topRowBar: {
    position: "relative",
    height: 5,
    width: "100%",
    background: "var(--wm-well)",
    borderRadius: 999,
    overflow: "hidden",
  },
  topRowBarFill: {
    position: "absolute",
    top: 0,
    left: 0,
    bottom: 0,
    borderRadius: 999,
  },
};
