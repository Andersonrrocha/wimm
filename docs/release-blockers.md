# Release blockers

Work that must land **before** the next `v*` tag. `release-desktop.yml`
triggers on `v*` and `electron-updater` is wired to GitHub releases, so
anything on this list reaches an installed user's machine rather than CI.

A blocker leaves this file only when it is done or when the owner records why
it is no longer one. Nothing here is a nice-to-have.

---

No open blockers.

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

3. **Nothing had ever run against the real OpenAI service** — done
   2026-12-18. Live on the owner's Windows machine: sign-in, Test connection
   (`gpt-6-luna` from the plan's own catalog) and a real Banrisul import whose
   preview showed ChatGPT suggestions in the right categories. The run also
   fixed four bugs on the way: file uploads over 100 KB failing in local
   mode, cross-type AI suggestions showing as no category, and the Banrisul
   parser dropping IOF lines and checking totals per page. Findings of each
   live run, kept for reference:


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

   **Instrumentation: done 2026-12-16.** What remains is the live run itself.

   - `ChatGptDiagnostics` (`apps/api/src/ai/local-only/chatgpt-diagnostics.ts`)
     records every step of sign-in, refresh and categorization. Each OpenAI
     response is recorded as a credential-free summary: endpoint, status, field
     names, granted `scope`, `expires_in`, the id_token's claim names with
     `noncePresent`, JWKS key shapes, the model the API ran, and error
     `code`/`message`. Each event is logged by the API (the `pnpm dev` terminal)
     and kept in memory.
   - `POST /ai/chatgpt/test` runs one categorization of a fictitious row through
     the real path and says where it stopped: `connection`, `scope`, `token`,
     `request` (with status and code) or `response`. In the app it is the
     **Test connection** button in Settings → Preferences → AI → ChatGPT.
   - `GET /ai/chatgpt/diagnostics` returns the trail. In the app it is the **Copy
     diagnostics** button.

   **First live run (2026-12-17, Windows, owner's account):**
   - **Sign-in worked end to end.** The browser opened, the loopback callback
     arrived, and the id_token verified, so `nonce`, the JWKS shape and the
     issuer/audience assumptions all held.
   - **The categorization request was refused.** OpenAI's "Sign in with ChatGPT"
     preview limitations (`developers.openai.com/siwc/token-sharing-open-source/preview-limitations`)
     require `stream: true` and `store: false` on plan requests, and reject
     `max_output_tokens`, among others. The request sent `max_output_tokens` and
     did not stream.
   - **Fixed 2026-12-18; to be confirmed by the next live run:**
     - Requests now stream, and the SSE answer is read, including plan errors
       that arrive inside the stream on an HTTP 200.
     - `max_output_tokens` is gone.
     - The model is no longer pinned: it is the cheapest text model in the
       account's own `GET /v1/models` list (`nano`, then `mini`), with
       `gpt-5-mini` only as a fallback.

   **Second live run (2026-12-18):** the plan token reaches only the Codex
   catalog. `gpt-5-mini` was refused with 400 `model_not_found`, subreason
   `model_not_in_accessible_catalog` ("not supported when using Codex with a
   ChatGPT account"). The trail had no `/v1/models` event, so that run used a
   build from before the model list was read. Now:
   - Candidates are ranked small Codex model first, then Codex, `nano`, `mini`,
     the rest, `-max` last, from the account's list plus a short list of known
     Codex ids.
   - A `model_not_found` 400 moves to the next candidate, up to six, and the
     refused model is not tried again. The accepted model is reused for six hours.

   **Third live run (2026-12-18):**
   - `GET /v1/models` with a plan token returns the plan's Codex catalog as
     `{ models: [{ slug, visibility, supported_in_api, priority, ... }] }`, in
     priority order. Ids outside it (all the guessed `*-codex*` ids) are refused.
     The catalog's light tier is `luna` (for example `gpt-6-luna`).
   - A model from the catalog was accepted, then the body was refused with
     "Input must be a list": `input` has to be a list of items.
   - Now: candidates come from the catalog alone (`luna`/`nano`/`mini`/`lite`
     first), with the observed `luna` ids only as a fallback, and `input` is one
     user message.
   - Still to confirm live: that the strict `json_schema` output format is
     accepted, and whether an `instructions` field is required.

   **Fourth live run (2026-12-18): Test connection passed.** `gpt-6-luna`
   answered over the stream with the strict `json_schema` format, no
   `instructions` field needed, `store: false` echoed back, and one valid
   suggestion parsed from the fictitious row (about 300 tokens). Every
   assumption on the checklist below held or was corrected above.
   - Diagnostics now leave out `safety_identifier`, `prompt_cache_key` and
     `user`, and summarize the model catalog by its size.
   - A real import with ChatGPT suggestions was then checked in the preview
     by the owner (2026-12-18), which closed this blocker.

   **Live-run checklist:**
   1. Connect.
   2. Press **Test connection**.
   3. Copy the diagnostics.
   4. Read each assumption off the trail:
      - the `exchange` event's `scopes` and `expiresInSeconds`;
      - the token response's `identityTokenShape.noncePresent`;
      - the JWKS `keys` shape;
      - the `test` event's `model` and `errorCode`.
