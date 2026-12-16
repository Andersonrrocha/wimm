-- Data fix: credit card due dates computed by the billing-cycle rule.
-- Same fix as the PostgreSQL migration 20261216150000_fix_card_due_dates;
-- see it for the reasoning.
--
-- Dates are stored by the Prisma SQLite adapter as ISO-8601 text,
-- 'YYYY-MM-DDTHH:MM:SS.sss+00:00'. Rows due at UTC midnight came from the
-- rule; statement imports store noon and are left alone.
UPDATE "Transaction"
SET "expectedDueDate" = (
  SELECT printf(
    '%04d-%02d-%02dT00:00:00.000+00:00',
    "Transaction"."billingCycleYear",
    "Transaction"."billingCycleMonth",
    min(s."dueDay", f.days)
  )
  FROM "Source" AS s,
    (SELECT CAST(strftime('%d', printf('%04d-%02d-01', "Transaction"."billingCycleYear", "Transaction"."billingCycleMonth"), '+1 month', '-1 day') AS INTEGER) AS days) AS f
  WHERE s."id" = "Transaction"."sourceId"
)
WHERE "billingCycleYear" IS NOT NULL
  AND "billingCycleMonth" IS NOT NULL
  AND "expectedDueDate" IS NOT NULL
  AND substr("expectedDueDate", 11) = 'T00:00:00.000+00:00'
  AND substr("expectedDueDate", 1, 7) = strftime('%Y-%m', printf('%04d-%02d-01', "billingCycleYear", "billingCycleMonth"), '+1 month')
  AND EXISTS (
    SELECT 1
    FROM "Source" AS s,
      (SELECT CAST(strftime('%d', printf('%04d-%02d-01', "Transaction"."billingCycleYear", "Transaction"."billingCycleMonth"), '+1 month', '-1 day') AS INTEGER) AS days) AS f
    WHERE s."id" = "Transaction"."sourceId"
      AND s."type" = 'CREDIT_CARD'
      AND s."closingDay" IS NOT NULL
      AND s."dueDay" IS NOT NULL
      AND min(s."dueDay", f.days) > min(s."closingDay", f.days)
  );
