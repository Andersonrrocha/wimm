# WIMM — Roadmap: bank sync (Meu Pluggy), card-bill reconciliation, hosted tier

Written 2026-12-16. Records the owner's decisions of that day and the order of work.
Each numbered step below gets its own detailed plan when it starts.

---

## Decisions (owner, 2026-12-16)

1. **Two desktop packages, one codebase.** They differ only in the start screen:
   - **Public / local:** profile on local SQLite, no login. Freely distributed.
   - **Login / hosted:** connects to the owner's VPS. Not published — the owner hands
     it personally to close friends and family.
   No single build offers both options.
2. **Hosted extras are per-user feature flags enforced by the server** (invite-only
   users on the VPS). Nothing that grants access is decided by a flag compiled into
   the client.
3. **ChatGPT plan usage is allowed on the VPS** for the owner's and family's personal
   use — the owner's decision and responsibility, on their own accounts. This reverses
   `apps/api/scripts/verify-ai-hosted-composition.ts`; its own header asks for removal
   "by decision", and this is that decision. Remove (or invert) the check in the step
   that ships the hosted tier, not before.
4. **Bank data comes from Meu Pluggy** (Pluggy's free personal tier), with file
   imports (CSV/OFX/PDF) kept for anything it does not cover. Paid Open Finance
   aggregators (Belvo and similar, ≥ USD 1,000/month) are out.
5. **A card's bill payment must not count as an expense** on top of the card's
   purchases, and the purchases keep their own categories.

Institutions in use: Nubank (PF and PJ accounts, credit card), Mercado Pago (account,
credit card), Sicredi (credit card), Banrisul (credit card).

---

## Meu Pluggy — facts from the official docs (docs.pluggy.ai, read 2026-12-16)

- Free, non-commercial, **up to 5 connections**, same holder. Each family member uses
  their **own** Meu Pluggy account and credentials — a "bring your own data source",
  like BYOK. That is what makes it fit both packages.
- Banrisul, Mercado Pago, Nubank and Sicredi are on Open Finance in **Personal and
  Business** contexts (each context is a separate connector). Five holders/contexts in
  use: Nubank PF, Nubank PJ, Mercado Pago, Sicredi, Banrisul — exactly the limit.
- Auth: `POST /auth` with `clientId` + `clientSecret` → `apiKey`, sent as `X-API-KEY`.
  `GET /v2/items` is not available on Meu Pluggy; the `itemId` is copied from the
  Dashboard.
- Items refresh every 24 h and cannot be refreshed on demand. The Meu Pluggy
  authorization lasts **one year** (`consentExpiresAt`); after that reads come back
  empty and the item reports `USER_AUTHORIZATION_EXPIRED`. Renewing may change the
  `itemId`.
- **Open bill:** card purchases on a bill that is not yet due come as `PENDING`
  without `billId`; they become `POSTED` with `billId` once due. This is what lets the
  app compute Banrisul's running bill before closing.
- `installmentNumber` and `totalInstallments` are returned. Nothing groups the
  installments of one purchase — heuristics only.
- **Card transaction ids are not stable** across a bill closing (delete + re-create).
  `providerId` is stable on Open Finance connectors; otherwise reconcile on
  date + amount + description. This must feed our fingerprint, never the Pluggy `id`.
- Bills (`/bills`) carry `totalAmount`, `dueDate` and `payments[]` (amount, date,
  mode) — the anchor for matching the checking-account payment to the bill.
- Do not create transactions from a bill's `financeCharges`; they also appear as card
  transactions.

---

## Order of work

0. **Explore Meu Pluggy with real data** (no product code). Connect the Pluggy
   Passport MCP as a claude.ai connector, read the owner's own accounts, and record
   per institution: does the open bill show up, how installments arrive, whether
   Nubank PJ connects, what `providerId` looks like. Output: a short findings note
   appended to this file.
1. **Release blocker 1 — incremental SQLite migrations** (`docs/release-blockers.md`).
   First because every step after this changes the schema.
2. **Release blocker 2 — `assert:constraints`.**
3. **Transfers and card-bill reconciliation.** A transfer between the user's own
   sources (two linked legs, excluded from expense reports). In the import preview,
   propose linking a checking-account debit to a card bill by amount, date near the
   due date and description; the user confirms. Also covers PIX between own accounts.
   *Done 2026-12-16:* `Transfer` model (one or two legs, keep their kind; reports
   skip legs), `GET /transfers/suggestions` (matching legs; card bill by exact
   imported total or by description near the due date), `POST /transfers` with an
   optional card-bill adjustment row for a positive residual, `DELETE` unlinks,
   "not a transfer" is remembered. Suggestions are reviewed on the Transactions
   page after import rather than inside the import preview, so they work whichever
   statement (card or checking) is imported first. Manual transfer entry from
   Quick add is not built yet.

   **Due-date rule fixed 2026-12-16.** `calculateCreditCardBillingCycleContext`
   used to put every due date in the month *after* the closing month, so cards whose
   due day follows the closing day (closing 5, due 15 -- every card the owner uses)
   landed one bill late in the payment-month view and in bill matching. Due is now
   the first `dueDay` after the closing date. Data fix migrations
   (`20261216150000_fix_card_due_dates`, SQLite `0002_fix_card_due_dates`) rewrite
   only rows still holding the old rule's value (UTC midnight, month after the cycle);
   statement imports (stored at noon, date from the file) are untouched. Still open:
   editing a card's closing/due day does not recompute its existing rows.
4. **Meu Pluggy as an import source.** Per-profile credentials stored like the BYOK
   key; each sync lands as a previewed `ImportBatch` with fingerprint deduplication.
   Expiry of the yearly authorization surfaced to the user, not swallowed.
   *Done 2026-12-16:* `apps/api/src/imports/pluggy/` (`/imports/pluggy/*`): credentials
   encrypted with the profile's AI key secret, items by id, each Pluggy account linked
   to one source of the matching type, `POST /imports/pluggy/preview` returns the
   regular preview (format `PLUGGY`) and `POST /imports/commit` stores it, now with a
   per-row `statementBilling`. Desktop: Settings → Bank sync, and a sync button on the
   Import page for linked sources. Checked against the real API (three items): every
   account synced, a second sync found nothing new, and the card payments paired
   with the checking debits as `MATCHING_LEGS` suggestions. Open: pending card rows
   are not imported (see findings); two genuinely identical rows on the same day
   share a fingerprint and the second is skipped (same as file imports).
   **Nubank PJ is out of scope (owner, 2026-12-16):** that account only receives money
   from abroad, which is then moved to PF. No PJ item is connected, so the PF credit
   coming from PJ is plain income, with no transfer leg to pair it with.

   *Open card bills (added 2026-12-16):* `GET /imports/pluggy/open-bills` and a
   Dashboard panel show each linked card's running bill, computed live and never
   stored; reports and the payment-month view are unchanged. See the findings below.
5. **Hosted tier.** Login package build, server-side per-user feature flags,
   invite-only registration, ChatGPT plan usage on the VPS (decision 3).
   *Done 2026-12-16, except ChatGPT on the VPS:*
   - **Registration:** `REGISTRATION_MODE=open|invite|closed` (older
     `ALLOW_REGISTRATION=false` still means closed). `GET /auth/registration` tells
     the register screen which form to show. Invites are single-use, expire, store
     only a sha256 of the code, and may grant flags; spending one is a guarded
     update inside the user-creation transaction.
   - **Feature flags:** `UserFeatureFlag` rows, returned as `User.featureFlags`.
     The first flag is `SERVER_AI` (AI with the server's own Anthropic key): the
     server refuses `aiCategorizationMode=SERVER` without it and the key resolver
     never spends the server key on a user without it; the settings screen hides
     the option. A local profile never has flags.
   - **Operator CLI** (inside the API container on the VPS):
     `pnpm run admin invite create --flags=SERVER_AI --note=… [--days=14]`,
     `invite list|revoke`, `flags list|grant|revoke --email=… --flag=…`.
   - **Login package:** `WIMM_API_URL=https://…/api pnpm --filter @wimm/desktop
     run package:hosted`. Same code, `WIMM_EDITION=hosted` at build time: never
     opens a local profile (no profile/backup bridges), `connect-src` widened to the
     server's origin only, no auto-update (the public feed carries the local
     package), app id `com.wimm.desktop.hosted` ("Wimm Hosted", installs beside the
     public app), output in `release-hosted/`, `--publish never`.
   - Verified: invite-only registration, flags and the CLI against PostgreSQL and
     SQLite; the hosted renderer build in Chromium with its real CSP (wrong code
     refused, valid code registers and grants `SERVER_AI`). Not verified: the
     packaged Electron app itself -- the Electron binary cannot be downloaded in
     the cloud session.
   - **ChatGPT plan usage on the VPS: built 2026-12-18** (phase C below).

Release blocker 3 (live OpenAI run): closed 2026-12-18 (see `docs/release-blockers.md`).

**ChatGPT plan usage — the order agreed on 2026-12-16:**
- **A. Instrumentation.** Done 2026-12-16. The diagnostic trail plus the "Test
  connection" and "Copy diagnostics" buttons; see release blocker 3.
- **B. Live run on the owner's machine.** Done 2026-12-18 on his Windows PC
  (Remote Control was not available; he ran the app and pasted the trail).
- **C. ChatGPT on the VPS.** Starts only after B, because it reuses the same
  sign-in.
  - The desktop runs the sign-in locally and hands the tokens to the server,
    encrypted per user.
  - The server stores them, refreshes them and makes the calls, so imports made
    on the VPS (mobile included) can use them.
  - Only the desktop can connect.
  - Gated by a new `CHATGPT_PLAN` flag, granted by invite.
  - Confirmed by the owner 2026-12-18; built the same day:
    - API: `ai/hosted-chatgpt/` (routes `status`, `client`, `relay`, `test`,
      `disconnect` under `/ai/chatgpt`). Every route but `disconnect` needs the
      flag, and the provider is registered behind it. The relay accepts only a
      `127.0.0.1` `/auth/callback` redirect. No diagnostics route on the server.
    - Shared code moved to `ai/chatgpt/`; `ai/local-only/` keeps only the
      loopback sign-in, and `verify-ai-hosted-composition.ts` still keeps it
      out of the hosted root.
    - Desktop (hosted package): main runs the browser sign-in
      (`chatgpt-hosted-sign-in.ts`), the renderer relays the result. The
      ChatGPT panel shows only with the flag; "Copy diagnostics" is local only.
    - Not verified: a real sign-in through the hosted package against the VPS.
    - To enable for someone: `pnpm run admin flags grant --email=… --flag=CHATGPT_PLAN`
      (or `invite create --flags=CHATGPT_PLAN`).

---

## Step 0 findings — Banrisul via Pluggy Passport MCP (2026-12-16)

Only Banrisul (PF) was connected at the time. No amounts or merchants are recorded
here on purpose; the findings are structural.

**Coverage.** One item exposes the checking account and the credit card, plus
investments, loans and identity. Six closed bills come back with `dueDate`,
`totalAmount` and `minimumPaymentAmount`.

**Open bill — the Banrisul problem is solvable.** Purchases after the closing date
come as `PENDING`; purchases before it as `POSTED`. Banrisul also posts the **next
installment of every running plan ahead of time**, dated on the next closing, as
`PENDING`. So *running bill = PENDING purchases since closing + those pre-posted
installments*, which is exactly what the owner sums by hand today.

**Installments are only in the description on this view.** Posted rows end in
`NN/MM` (`04/10`); the pre-posted next installment carries the purchase's *original*
description (merchant + city, no `NN/MM`) and the same amount. The MCP view does not
return `installmentNumber`, `billId` or `providerId`; the REST API does (per the docs).
**The integration must use the REST API, not the MCP.** The MCP is for exploration.

**Bill payment — both legs are visible, and they match exactly.**
- Checking account: `DEBIT`, category `Transfer - Bank Slip`, description
  `PAGAMENTO BOLETO`, amount == the bill's `totalAmount`, paid on or a few days
  before `dueDate`.
- Credit card: `CREDIT`, category `Credit card payment`, same amount, same day
  (description varies: `PGTO HOME/OFFICE BANKING`, `SAQUE`).
Match rule for step 3: amount equal to a bill's `totalAmount` + date within the
bill's due window + card-side `Credit card payment` → one transfer, not an expense.

**Other own-money movements that must not count as income/expense:**
- Automatic CDB sweep: `APLICACAO AUTOMATICA CDB` (out) / `RESGATE CDB AUTOMATICO`
  (in), categories `Investments` / `Fixed income`.
- PIX from the owner's other accounts: category `Same person transfer` — pairs with
  a debit on the other institution once it is connected.
- Cash withdrawal at the branch, also tagged `Same person transfer`.
So step 3's "transfer" concept must cover investment sweeps and own-account PIX, not
only card bills.

**Sign convention is per account type.** Checking debits come negative; card
purchases come positive `DEBIT`; the card-side payment is a `CREDIT` with a negative
amount. Normalise on `type`, never on the sign of `amount`.

**Foreign currency.** Some card rows are in `USD` with IOF posted as separate BRL
rows. The import must use the amount in the account currency (the REST API's
`amountInAccountCurrency`), never the original-currency amount.

**Pluggy's categories are hints only** — English labels, and several are plainly
wrong (software subscriptions as `Transfers`, a toy shop as `Telecommunications`).
Our rules + AI categorization stay authoritative; Pluggy's category can feed the AI
prompt as a hint.

**Still to check:** Nubank PJ (the MCP only shows CPF-verified connections, so PJ
may need the REST API) and Sicredi.

## Step 0 findings — bill total vs. itemised purchases (Nubank, Mercado Pago, Banrisul)

The owner noticed that, even in Open Finance apps, a card bill's total does not match
the sum of its itemised purchases. Reconstructing each bill from the transaction list
(no amounts recorded here on purpose) gave:

- **Nubank and Mercado Pago reconcile to the cent** once the right *closing date* is
  used. The closing date is not fixed: it sits roughly 7–8 days before the due date
  and moves by a day or two between months. Summing "purchases in the calendar month"
  or "up to N days before the due date" misses or double-counts the purchases near the
  boundary, which is the mismatch people see.
- **Banrisul gets within ~0.05%–1.2% but not to the cent** from the MCP view, for
  reasons the REST API should remove:
  - foreign-currency purchases are listed in their original currency only; the BRL
    amount has to be inferred from the matching "IOF SOBRE TRANSACAO NO EXTERIOR" row
    (3.5% of the BRL amount). REST exposes `amountInAccountCurrency`.
  - installments of every running plan are posted on the closing day with `NN/MM` in
    the description; the closing day itself is not exposed, and some rows arrive with
    a masked description (`••/••`), so a missing or masked installment row leaves a
    residual.
  - REST gives `billId` on each posted card transaction, which makes the grouping
    exact instead of inferred from dates.
- The bill payment credit on the card side ("PGTO HOME/OFFICE BANKING", "Pagamento
  recebido") is in the same list as purchases and must be excluded from the sum.

**Design consequence for step 3:** the bill total (`bill.totalAmount`) is the
authority for cash flow; itemised purchases are the authority for categories. When a
bill is reconciled, any residual between the two is kept as an explicit, visible
adjustment line on that bill (never silently spread over categories), so reports sum
to what was actually paid while category detail is kept. Grouping uses `billId` when
present and falls back to the closing-date window otherwise.

## Step 4 findings — Pluggy REST API with real items (2026-12-16)

Read with the owner's Meu Pluggy credentials, through the REST API (not the MCP).
Structural only: no amounts, merchants or ids.

**Items.** Three item ids were configured: Mercado Pago, Nubank and Banrisul, all
`PERSONAL_BANK`, Open Finance, `status=UPDATED`, `executionStatus=SUCCESS`. **No
Nubank PJ item was among them**, so PJ is still unverified. `consentExpiresAt` came
back `null` on all three, so the yearly expiry cannot be predicted from the item:
it is detected when it happens (`error.code` / `status`) and surfaced then.

**`GET /transactions` is gone for this application.** It answers
`410 ENDPOINT_DEPRECATED` (applications created after 2026-06-02; everyone else
loses it on 2026-12-31). The integration uses `GET /v2/transactions`:
`accountId`, `dateFrom`/`dateTo` (yyyy-mm-dd), and an opaque `next` query string
to append until it is `null`. It rejects unknown parameters (no `pageSize`).
`GET /bills` is unchanged (page-based).

**Coverage per account type.**
- Checking accounts (all three): every row has `description`, `amount`, `date`,
  `type`, `status`, `category`, `operationType`, `paymentData`. Almost all `POSTED`.
- Cards (all three): `creditCardMetadata` on every row. Posted rows carry
  `billId` (100% of `POSTED`, 0% of `PENDING`). `installmentNumber` /
  `totalInstallments` / `purchaseDate` on installment rows. `billPostDate`,
  `billForecastDate`, `paymentType`, `transactionDateTime` on (nearly) all rows.
- **`providerId` was absent on every row of every account**, Open Finance or not.
  Deduplication therefore rests on date + amount + description (our fingerprint),
  as planned for the fallback.
- Bills: `dueDate`, **`billClosingDate`**, `totalAmount`, `payments[]`,
  `financeCharges` on every bill. Closing→due is 5 days (Mercado Pago), 7–9
  (Nubank), 10–12 (Banrisul).
- Card-side bill payments: `type=CREDIT`, category `Credit card payment`,
  `operationType=PAGAMENTO_FATURA` (Nubank, Mercado Pago) or `PAGAMENTO`
  (Banrisul). Banrisul refunds come as `operationType=ESTORNO`.

**Does REST close the Banrisul gap?**
- Foreign currency: **yes.** All USD rows (Banrisul and Nubank) carry
  `amountInAccountCurrency`.
- Closing date: **yes.** `billClosingDate` is on every bill.
- Grouping: **yes.** `billId` on every posted card row, so a purchase's bill is
  known exactly instead of inferred from dates.
- Masked descriptions: none seen through REST.
- Installment numbers: in `creditCardMetadata` (Banrisul also keeps `NN/MM` in the
  description on most of them). Installment rows are dated on the bill posting day
  for Nubank and mostly for Banrisul, on the purchase date for Mercado Pago.
- Bill total vs. itemised posted rows (payments excluded, refunds subtracted,
  `amountInAccountCurrency` used): Nubank and Mercado Pago match to the cent (or
  within 0.002%) on every bill but the two oldest, which lie before the data
  window. Banrisul matches exactly on the two most recent and one more bill, and
  is off by 0.4%–8% on others, more on the oldest bills (data window). So the
  residual is smaller but not gone for Banrisul; the explicit bill-adjustment row
  from step 3 stays the way to absorb it.

**Pending rows are not imported.** Card rows are `PENDING` until their bill
closes, then deleted and re-created as `POSTED`, and Banrisul's pre-posted next
installment changes description when it posts (`NN/MM` appended). A pending row
imported today would not share a fingerprint with its posted self, so it would
duplicate. The sync imports `POSTED` rows only and reports how many pending rows
it left for later (an `info` warning in the preview).

**What the import does with each row.**
- Kind from `type` (`DEBIT` → expense, `CREDIT` → income), never from the sign.
- Amount: `amountInAccountCurrency` when the row's currency differs from the
  account's, else `amount`. A foreign row without it is skipped with a warning.
- Card rows with `billId`: the bill's `dueDate` and `billClosingDate` become the
  row's own due date and billing cycle (each row can belong to a different bill,
  so this is per row, not per import). A `billId` with no matching bill falls back
  to the card's closing/due days, with a warning.
- Card-side bill payments are imported as income on the card, so the existing
  `MATCHING_LEGS` transfer suggestion pairs them with the checking-account debit.
- Each sync is an `ImportBatch` with format `PLUGGY`, previewed first and
  deduplicated by fingerprint like a file import.

## Open card bills — findings (2026-12-16)

Real API, three cards (Mercado Pago, Nubank, Banrisul). Structural only.

- **`billForecastDate` is `YYYY-MM`, the closing month of the bill a row is
  expected on.** On posted rows it equals the closing month of the row's
  `billId` bill in every Nubank and Banrisul row (98/98, 612/612) and 6/7 for
  Mercado Pago. Every pending row carries it.
- **Pending rows span several bills.** Besides purchases since the last
  closing, they include the pre-posted installments of every running plan,
  dated on future closings up to nine months ahead (Banrisul). So the open bill
  is "rows whose forecast month is the next closing month", not "rows since
  the last closing".
- **Grouping by bill beats a date window.** Recomputing closed bills from a date
  window (previous closing, closing] was off by up to ~2% because installments
  are dated outside their cycle; grouping by bill was exact.
- **Estimated dates.** Next closing and due = last closed bill + one month.
  Checked against the last three closed bills of each card: due exact
  everywhere, closing exact for Nubank and off by ±1 day on two Banrisul bills
  (its closing day moves between the 4th and 5th).
- **Manual check: running total vs. the closed bill's `totalAmount`.** Each of
  the last three closed bills was fed back to the computation as if still open
  (its rows marked pending, the bill before it as the last closed one):
  - Nubank: 0.000% on all three.
  - Banrisul: 0.000% on the latest; 0.44% and 7.9% on the two before, the same
    residual the step 4 findings already saw between those bills and their
    itemised rows (the data, not the computation).
  - Mercado Pago: only one closed bill was returned, so there was nothing to
    recompute; its open bill reads normally.
- Card-side bill payments (`PAGAMENTO_FATURA` / `Credit card payment`) are
  excluded; refunds and cashback are subtracted.
- Without any closed bill from the bank, the dates fall back to the card's
  configured closing/due days, and rows without a forecast fall back to the
  date window.
