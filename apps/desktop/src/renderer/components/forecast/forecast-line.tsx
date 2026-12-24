import { ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { cn } from "../../lib/cn";
import { dateFnsLocaleForLang } from "../../lib/date-fns-locale";
import { useForecast } from "../../lib/use-forecast";
import { formatCurrency, formatDay } from "./format";

/** One line on the home that leads to the forecast. Nothing until there is a balance. */
export function ForecastLine(): JSX.Element | null {
  const { t, i18n } = useTranslation();
  const locale = useMemo(
    () => dateFnsLocaleForLang(i18n.language),
    [i18n.language],
  );
  const { data: forecast } = useForecast();
  if (!forecast || forecast.free === null) return null;

  const free = Number(forecast.free);
  const next = forecast.events.find((e) => e.type !== "INCOME");
  return (
    <Link
      to="/forecast"
      className="flex items-center gap-x-3 rounded-md px-[18px] py-1.5 text-wm-sm text-fg-muted no-underline transition-colors duration-wm-fast hover:bg-surface-1"
    >
      <span className="whitespace-nowrap">
        {t(free < 0 ? "forecast.short" : "forecast.free")}{" "}
        <b
          className={cn(
            "wm-num ml-1 font-semibold",
            free < 0 ? "text-negative" : "text-fg",
          )}
        >
          {formatCurrency(Math.abs(free))}
        </b>
      </span>
      {next ? (
        <span className="min-w-0 truncate border-l border-line pl-3">
          {t("forecast.nextOut", {
            what:
              next.type === "BILL"
                ? t("forecast.bill", { card: next.description })
                : next.description,
            amount: formatCurrency(next.amount),
            date: formatDay(next.date, locale),
          })}
        </span>
      ) : null}
      <span className="ml-auto flex shrink-0 items-center gap-1 text-fg">
        {t("forecast.open")}
        <ChevronRight className="size-3.5" aria-hidden />
      </span>
    </Link>
  );
}
