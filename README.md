# ArXiv Sieve

Sort papers before they rot in your inbox.

ArXiv Sieve is a small research desk for turning Scholar Inbox emails and arXiv links into a searchable paper library. It queues papers, summarizes them with Gemini, sends one email report per paper, and keeps the whole triage loop visible in a clean ops view.

![ArXiv Sieve screenshot](public/screenshot.png)

## What It Does

- Accepts manual arXiv URLs and Scholar Inbox links.
- Ingests Scholar Inbox digest emails through Google Apps Script.
- Marks successfully ingested Gmail threads processed, with an opt-in read toggle.
- Resolves Scholar Inbox links without leaking private `sha_key` values.
- Queues papers in Supabase and processes ready jobs with retry/backoff.
- Summarizes papers with Gemini: overview, contributions, prior-work delta, and project ideas.
- Records versioned summary generation runs for local MLflow quality evaluation.
- Sends one Resend report email per paper with signed verdict links.
- Provides a dev-mode Chrome extension for adding arXiv pages with an optional initial verdict.
- Lets the curator rate papers, save project ideas, delete/reprocess/retry papers, and resend failed report emails.
- Keeps `/api/papers` public while all write actions require the curator passphrase cookie.
- Includes Activity/Ops views for current issues plus append-only event history: ingests, queue runs, job claims/completions/retries, report email status, and curator actions.
- Adds paper, project, author, and model views with search, filters, grid/list modes, and a clearly qualified personal-interest score based only on rated papers.
- Ships a lightweight PWA manifest so the existing mobile web flow can evolve toward web push before any native app work.

## Stack

- Next.js App Router
- Supabase Postgres
- Gemini via `@google/genai`
- Resend for report emails
- Vercel for hosting
- Google Apps Script for Gmail polling

## Product Shape

- **Public library:** anyone can browse papers using the compact phone navigation or the desktop research-desk layout.
- **Curator mode:** one passphrase unlocks write operations.
- **Queue runner:** manual Summarize clears all ready jobs; automatic post-ingest processing stays intentionally small.
- **Activity/Ops:** clickable issue tiles explain what is blocked and provide actions like opening papers or resending report emails.
- **Email loop:** report emails include signed verdict links, so ratings can be changed from email without logging in.

## Local Setup

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

## Environment

Create `.env.local` with the values from `.env.example`. The important split is:

- public visitors can read `/api/papers`
- admin-only routes require `ADMIN_PASSWORD` and `ADMIN_SESSION_SECRET`
- Apps Script uses `EMAIL_INGEST_SECRET`
- signed email verdict buttons use `EMAIL_ACTION_SECRET`
- the local Chrome extension uses `EXTENSION_API_SECRET`
- queue processing can be triggered by admin actions, email ingest, or cron-style calls
- `APP_BASE_URL` must be the deployed URL in production so email links point to the right app
- Resend requires a verified sender domain for `REPORT_EMAIL_FROM`

## Database

The database is managed through ordered migrations in `supabase/migrations/`.
The baseline migration is safe both for a fresh local database and for the
existing populated Supabase project. It defines:

- `papers`
- `paper_processing_jobs`
- `paper_generation_runs`
- `gmail_ingested_messages`
- `saved_project_ideas`
- login rate-limit/audit tables
- `admin_audit_events`, currently used as the append-only activity log

Initialize or rebuild the local database with:

```bash
npx supabase start
npx supabase db reset
```

The baseline was applied to the existing project on 2026-08-02. To verify local
and remote migration history before future changes:

```bash
npx supabase link --project-ref your-project-ref
npx supabase migration list
```

The applied baseline preserved existing rows, added validated numeric
invariants, and made the server-only Supabase access model explicit. See
`supabase/README.md` for the migration workflow and
`docs/operations.md` for queue and report-delivery recovery.

## Gmail Ingest

Copy `scripts/google_apps_script.gs` into Google Apps Script, set:

- `PAPER_LIBRARY_WEBHOOK` to `https://your-domain/api/ingest/scholar-email`
- `PAPER_LIBRARY_SECRET` to the same value as `EMAIL_INGEST_SECRET`

The script logs sanitized diagnostics and labels processed threads so failed webhook calls can be retried.
By default `MARK_READ_ON_SUCCESS` is `true`, so Gmail threads are marked read only after the webhook returns 2xx.

## Chrome Extension

The unpacked extension lives in `chrome-extension/`. Set `EXTENSION_API_SECRET`,
load that folder through `chrome://extensions` with Developer mode enabled, then
save your deployed app URL and the same secret in the extension options.

It tries to show a right-edge **Sieve** button on arXiv pages and also includes a
toolbar popup fallback for Chrome PDF viewer pages.

## Summary Quality Evaluation

ArXiv Sieve records generation metadata whenever a paper is summarized:
prompt version, prompt text, production model, structured output, latency, status,
and error. This powers local/offline MLflow evaluation without putting MLflow in
the production request path.

The release gate runs the exact production prompt and default model against a
fixed five-paper corpus, judges each result against its PDF, and fails when an
aggregate threshold regresses. The corpus covers architectural, mechanistic,
mathematical, systems, and limited-evidence papers from the real library.

Install the pinned evaluator dependencies:

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r evals/requirements.txt
```

Run the fixed regression gate:

```bash
npm run eval:summary
```

Results are written to `artifacts/summary-eval.json`. GitHub Actions runs the
same gate whenever the production prompt, default model, generation code, or
evaluator changes. See `evals/README.md` for the change protocol and threshold
policy.

To inspect recent completed production generations in MLflow, start a local
server and run:

```bash
mlflow server --host 127.0.0.1 --port 5000
npm run eval:summary:recent
```

The evaluator uses a temperature-zero Gemini judge, logs aggregate metrics and
per-generation results, and can create MLflow traces with judge feedback. Use
`--latest-per-paper` with the recent-runs command to deduplicate papers. Paper
ratings are carried only as curator-interest context for production-run analysis;
they never enter the judge prompt or the quality gate.

## Intentional Non-Features

- Scholar Inbox rating sync is not implemented yet because there is no stable public rating-write API. The practical fallback is to open Scholar Inbox links manually when you want to update recommendation training there.
- Native iPhone/Apple Watch notifications are deferred. The next reasonable mobile step is web push for an installed PWA, keeping email verdict links as the reliable baseline.

## Quality Checks

```bash
npm run lint
npm run typecheck
npm run build
npm test
npm run test:browser
npm run test:eval
npm run db:types:check
npx supabase db reset
npx supabase test db
npx supabase db lint --local --schema public --level warning --fail-on error
```

The tests include HTTP smoke tests against the real Next API routes, queue and
generation-tracking contracts, an ingest-to-processing-to-report workflow test,
deterministic evaluation-policy tests, and Playwright coverage for curator-session
transitions, nested paper-row controls, dossier keyboard behavior, and the
phone-sized navigation and dossier layout. Browser
tests mock API responses and run against the production build, so they do not
mutate the configured Supabase project. HTTP smoke tests intentionally run without
Supabase credentials to verify auth boundaries and configuration failures.

Pull requests run the credential-free `Quality`, `Browser`, and `Database` jobs
in `.github/workflows/ci.yml`. They converge on the stable `Deterministic checks`
status used by branch protection. Dependency caches are keyed by
`package-lock.json`, but each job still runs `npm ci`; build output and
`node_modules` are never restored from cache. The networked Gemini judge remains
in the separately path-filtered `Summary quality` workflow and is not part of
the regular credential-free suite.

### Offline boundary

After locked npm dependencies and the Playwright browser are installed,
`npm run build`, the unit/evaluation suites, and `npm run test:browser` require
no outbound network access. Browser tests communicate only with their loopback
Next.js server and mock application API responses. The interface uses explicit
Arial/Helvetica and system-monospace stacks; lint rejects `next/font/google` so
a font change cannot silently reintroduce a build-time download. A locally
bundled font may be added later through `next/font/local`.

The following setup or intentionally networked operations remain outside that
offline boundary:

- `npm ci` and `npx playwright install` download dependencies when their caches
  are cold.
- Supabase database checks need Docker and may pull the pinned local-stack and
  type-generator images when they are not already present.
- `npm run eval:summary` downloads the fixed papers from arXiv and calls Gemini;
  the recent-run variant additionally reads Supabase and may report to MLflow.
- Deployments and production ingestion call their configured external services.

## Why It Exists

Scholar alerts are easy to ignore because each email is a tiny decision tax. ArXiv Sieve turns that stream into a queue, extracts the useful parts, and makes triage fast enough that reading actually happens.
