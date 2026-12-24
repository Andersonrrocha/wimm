import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { ForecastAccount, Source } from "@wimm/shared";
import { apiClient } from "../../lib/api-client";
import { toIsoDate } from "../../lib/dates";
import { Button } from "../ui/button";
import { Field } from "../ui/field";
import { Input } from "../ui/input";
import { Modal } from "../ui/modal";

/** Asks what each account holds now. An empty field means "unknown". */
export function BalanceModal({
  accounts,
  onClose,
}: {
  accounts: ForecastAccount[];
  onClose: () => void;
}): JSX.Element {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(accounts.map((a) => [a.sourceId, a.balance ?? ""])),
  );

  const save = useMutation({
    mutationFn: async () => {
      const asOf = toIsoDate(new Date());
      for (const account of accounts) {
        const text = values[account.sourceId]!.trim();
        // An untouched unknown stays unknown; a known one is confirmed as of today.
        if (text === "" && account.balance === null) continue;
        await apiClient.put<Source>(`/sources/${account.sourceId}/balance`, {
          balance: text === "" ? null : Number(text),
          asOf,
        });
      }
    },
    // Also after a failure half way: the accounts before it were saved.
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["reports"] }),
        qc.invalidateQueries({ queryKey: ["sources"] }),
      ]),
    onSuccess: onClose,
  });

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t("forecast.balanceTitle")}
      maxWidth={440}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="m-0 text-wm-sm text-fg-muted">
          {t("forecast.balanceHelp")}
        </p>
        {accounts.map((a) => (
          <Field key={a.sourceId} label={a.name}>
            <Input
              type="number"
              step="0.01"
              min="-21474836.47"
              max="21474836.47"
              className="wm-num"
              value={values[a.sourceId]}
              placeholder={t("forecast.balanceUnknown")}
              onChange={(e) =>
                setValues((v) => ({ ...v, [a.sourceId]: e.target.value }))
              }
            />
          </Field>
        ))}
        {save.isError ? (
          <p role="alert" className="m-0 text-wm-sm text-negative">
            {t("forecast.balanceFailed")}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={save.isPending}>
            {t("forecast.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {save.isPending ? t("common.pleaseWait") : t("common.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
