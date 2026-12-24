import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  ForecastBill,
  ForecastEvent,
  ForecastResponse,
} from "@wimm/shared";
import { cn } from "../../lib/cn";
import { dateFnsLocaleForLang } from "../../lib/date-fns-locale";
import { billKey } from "./bill-key";
import { formatDay, formatWhole } from "./format";

const VISIBLE = 7;
const head = "pb-2 text-wm-sm font-medium text-fg-muted";

/** What comes in and goes out, with what is left in the account after each. */
export function UpcomingTable({
  forecast,
  selected,
  onSelect,
}: {
  forecast: ForecastResponse;
  selected: string | null;
  onSelect: (key: string) => void;
}): JSX.Element {
  const { t, i18n } = useTranslation();
  const locale = useMemo(
    () => dateFnsLocaleForLang(i18n.language),
    [i18n.language],
  );
  const [all, setAll] = useState(false);
  const { events } = forecast;
  const known = forecast.balance !== null;

  const billOf = (e: ForecastEvent): ForecastBill | undefined =>
    e.type === "BILL"
      ? forecast.bills.find(
          (b) =>
            b.sourceId === e.sourceId &&
            (b.dueDate === e.date || b.status === "OVERDUE"),
        )
      : undefined;
  const noteOf = (b: ForecastBill): string =>
    b.status === "OVERDUE"
      ? t("forecast.overdue", { date: formatDay(b.dueDate, locale) })
      : b.status === "OPEN"
        ? t("forecast.closes", { date: formatDay(b.closingDate, locale) })
        : t("forecast.closed");

  return (
    <>
      <table className="w-full border-collapse text-wm-md">
        <thead>
          <tr>
            <th className={cn(head, "w-[76px] text-left")}>
              {t("forecast.colDay")}
            </th>
            <th className={cn(head, "text-left")}>{t("forecast.colWhat")}</th>
            <th className={cn(head, "w-[110px] text-right")}>
              {t("forecast.colAmount")}
            </th>
            {known ? (
              <th className={cn(head, "w-[130px] text-right")}>
                {t("forecast.colLeft")}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {(all ? events : events.slice(0, VISIBLE)).map((e, i) => {
            const bill = billOf(e);
            const key = bill && billKey(bill);
            const isSelected = key !== undefined && key === selected;
            const left =
              e.balanceAfter === null ? null : Number(e.balanceAfter);
            return (
              <tr
                key={`${e.date}-${e.type}-${e.sourceId}-${i}`}
                className={cn(
                  "group relative isolate h-12 border-t border-line",
                  key && "cursor-pointer",
                )}
                onClick={key ? () => onSelect(key) : undefined}
              >
                <td
                  className={cn(
                    "text-fg-muted",
                    // Row highlight, wider than the row so the text has room. It lives in a
                    // cell because a pseudo-element on the row itself adds a column.
                    key &&
                      "before:absolute before:-inset-x-3 before:inset-y-px before:-z-10 before:rounded-sm before:transition-colors before:duration-wm-fast group-hover:before:bg-surface-1",
                    isSelected && "before:bg-surface-1",
                  )}
                >
                  {formatDay(e.date, locale)}
                </td>
                <td className="max-w-0 pr-3">
                  {bill && key ? (
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onSelect(key);
                      }}
                      className="flex w-full items-center gap-2 border-0 bg-transparent p-0 text-left text-fg"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold leading-tight">
                          {t("forecast.bill", { card: bill.sourceName })}
                        </span>
                        <span
                          className={cn(
                            "block truncate text-wm-sm leading-tight",
                            bill.status === "OVERDUE"
                              ? "text-warning"
                              : "text-fg-muted",
                          )}
                        >
                          {noteOf(bill)}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden
                        className={cn(
                          "size-4 shrink-0 transition-transform duration-wm-base ease-wm",
                          isSelected
                            ? "translate-x-1 text-fg"
                            : "text-fg-muted",
                        )}
                      />
                    </button>
                  ) : (
                    <span className="block truncate">
                      {e.type === "BILL"
                        ? t("forecast.bill", { card: e.description })
                        : e.description}
                    </span>
                  )}
                </td>
                <td
                  className={cn(
                    "wm-num text-right",
                    e.type === "INCOME" && "text-positive",
                  )}
                >
                  {e.type === "INCOME" ? "+" : "−"}
                  {formatWhole(e.amount)}
                </td>
                {left !== null ? (
                  <td
                    className={cn(
                      "wm-num text-right",
                      left < 0 ? "text-negative" : "text-fg-muted",
                    )}
                  >
                    {formatWhole(left)}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      {events.length > VISIBLE ? (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="self-start border-0 bg-transparent p-0 py-2 text-wm-sm text-fg-muted underline underline-offset-4 hover:text-fg"
        >
          {all
            ? t("forecast.showLess")
            : t("forecast.showMore", {
                count: events.length - VISIBLE,
                date: formatDay(forecast.horizonEnd, locale),
              })}
        </button>
      ) : null}
    </>
  );
}
