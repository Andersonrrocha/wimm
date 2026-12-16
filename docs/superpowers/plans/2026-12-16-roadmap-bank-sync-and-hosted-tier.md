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
4. **Meu Pluggy as an import source.** Per-profile credentials stored like the BYOK
   key; each sync lands as a previewed `ImportBatch` with fingerprint deduplication.
   Expiry of the yearly authorization surfaced to the user, not swallowed.
5. **Hosted tier.** Login package build, server-side per-user feature flags,
   invite-only registration, ChatGPT plan usage on the VPS (decision 3).

Release blocker 3 (live OpenAI run) stays with the owner's next AI session.
