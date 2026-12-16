# Release blockers

Work that must land **before** the next `v*` tag. `release-desktop.yml`
triggers on `v*` and `electron-updater` is wired to GitHub releases, so
anything on this list reaches an installed user's machine rather than CI.

A blocker leaves this file only when it is done or when the owner records why
it is no longer one. Nothing here is a nice-to-have.

---

## 3. Nothing has ever run against the real OpenAI service

**Owner:** Anderson
**Raised:** 2026-10-08 (final review of the ChatGPT plan-usage branch)

The ChatGPT plan-usage feature is complete, reviewed, and fully covered by
tests that use **injected doubles for every network edge**. The packaged app
was built and its `app.asar` verified module-by-module, but never launched.

At least five assumptions fail **closed and silently** if wrong — the feature
would simply never produce a suggestion, with no error a user could act on:

- whether the live `id_token` carries `nonce` (if it does not, `verifyIdentity`
  rejects every exchange)
- the JWKS document's shape
- that `chatgpt.tokens.use.direct` is the scope actually granted
- the model id (`gpt-5-mini`)
- the real `expires_in` against `EXPIRY_SKEW_MS = 300_000` — a token whose
  lifetime is 300s or less is already expired when stored, so every call
  rotates

Also unverified: that `shell.openExternal` actually opens a browser on any
platform, and that the `subscription_sharing_*` error codes arrive in the shape
`readErrorCode` reads.

**Instrument the first live run** rather than treating a silent no-suggestion
as a bug to debug from scratch.

---

## Closed

Numbers of open items stay as they were, because other documents cite them.

1. **The SQLite migration chain must become incremental** — done 2026-12-16.
   `0000_baseline` is frozen; each schema change is its own `NNNN_` migration,
   authored by `gen:sqlite-migration`; `assert:parity` compares the whole
   chain against `schema.sqlite.prisma` and refuses any change to a committed
   migration (`migration-checksums.json`). Workflow:
   `apps/api/prisma/migrations-sqlite/README.md`.

2. **`assert:constraints` had not run since the schema gained a constraint** —
   done 2026-12-16. Run against a PostgreSQL 16 built by `prisma migrate
   deploy` from the committed migrations: all 19 CHECK constraints present,
   validated and matching `check-constraints.ts`, and `prisma migrate diff
   --exit-code` reports no drift. A deliberately drifted declaration
   (`User_aiByokSource_check` missing `CHATGPT_PLAN`) made it fail as it
   should. **Still open, owner's hand:** add it to CI after `Apply migrations`
   — a cloud session cannot push changes under `.github/workflows/`:

   ```yaml
         - name: Check CHECK constraints
           run: pnpm --filter @wimm/api run assert:constraints
   ```
