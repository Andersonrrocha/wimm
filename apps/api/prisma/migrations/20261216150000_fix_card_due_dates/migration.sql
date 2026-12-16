-- Data fix: credit card due dates computed by the billing-cycle rule.
--
-- The rule used to put the due date in the month after the closing month
-- for every card. A card whose due day comes after its closing day (closes
-- the 5th, due the 15th) is due in the closing month itself, so those rows
-- sat one month late. billingCycleMonth/Year were right and are not touched.
--
-- Only rows still holding the old rule's value are rewritten: due at UTC
-- midnight (statement imports store noon and keep the statement's date) and
-- in the month right after the cycle month. Re-running changes nothing.
WITH candidate AS (
  SELECT
    t."id",
    t."expectedDueDate",
    make_date(t."billingCycleYear", t."billingCycleMonth", 1) AS cycle_start,
    s."closingDay",
    s."dueDay"
  FROM "Transaction" AS t
  JOIN "Source" AS s ON s."id" = t."sourceId"
  WHERE s."type" = 'CREDIT_CARD'
    AND s."closingDay" IS NOT NULL
    AND s."dueDay" IS NOT NULL
    AND t."billingCycleYear" IS NOT NULL
    AND t."billingCycleMonth" IS NOT NULL
    AND t."expectedDueDate" IS NOT NULL
),
sized AS (
  SELECT
    candidate.*,
    EXTRACT(DAY FROM cycle_start + INTERVAL '1 month' - INTERVAL '1 day')::int AS cycle_days
  FROM candidate
),
fix AS (
  SELECT
    "id",
    (cycle_start + (LEAST("dueDay", cycle_days) - 1))::timestamp(3) AS new_due
  FROM sized
  WHERE "expectedDueDate"::time = TIME '00:00'
    AND date_trunc('month', "expectedDueDate") = cycle_start + INTERVAL '1 month'
    AND LEAST("dueDay", cycle_days) > LEAST("closingDay", cycle_days)
)
UPDATE "Transaction" AS t
SET "expectedDueDate" = fix.new_due
FROM fix
WHERE t."id" = fix."id";
