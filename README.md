# ArXiv Sieve

Sort papers before they rot in your inbox.

ArXiv Sieve is a small research desk for turning Scholar Inbox emails and arXiv links into a searchable paper library. It queues papers, has a model read each one, and puts each one in front of you as a card to decide on with one tap or one key: in Telegram, or on the Triage screen.

![ArXiv Sieve screenshot](public/screenshot.webp)

## What It Does

- Accepts manual arXiv URLs and Scholar Inbox links.
- Ingests Scholar Inbox digest emails through Google Apps Script.
- Marks successfully ingested Gmail threads processed, with an opt-in read toggle.
- Resolves Scholar Inbox links without leaking private `sha_key` values.
- Queues papers in Supabase and processes ready jobs with retry/backoff.
- Reads each paper with Claude and writes a brief in four sections: the verdict, a short summary, what the paper adds, and two projects worth trying. The summary, what the paper adds and the projects also come in plain English. Below them are the claims with their evidence, the method, reasons for doubt and what to read in ten minutes.
- Judges each paper against your interest profile (read, skim or skip, with the reason) and points to related papers already in the library. Only the owner sees this verdict.
- Lets the owner have a paper analysed again by a chosen model (Claude or Gemini) and switch between the models' briefs.
- Sends each new paper to your Telegram chat as a card with Save, Skip and Later (see Telegram).
- Passes your verdicts back to Scholar Inbox as thumbs-up and thumbs-down, ten minutes after you decide (see Scholar Inbox).
- Provides a dev-mode Chrome extension for adding arXiv pages with an optional initial verdict.
- Lets the owner decide on papers, mark saved ones as read, save project ideas, and toss, re-analyze or retry papers.
- Keeps the library and the briefs public. Verdicts, relevance notes, the reading list and processing details go to the owner only, and every change needs the owner's session.
- Shows in Settings whether papers are coming in and being read, and which ones failed.
- Searches the library and filters it by tag, author and date, and for the owner by status and source. The filters are part of the page address, so they survive a reload and the Back button.
- Ships a lightweight PWA manifest so the existing mobile web flow can evolve toward web push before any native app work.

## Stack

- Next.js App Router
- Supabase Postgres
- Claude via `@anthropic-ai/sdk`, and Gemini via `@google/genai` as a second reader
- Telegram Bot API for cards and verdicts
- Vercel for hosting
- Google Apps Script for Gmail polling

## Product Shape

One column, three tabs and a settings icon. On a phone the tabs sit at the bottom.

- **Triage** `/triage`: the waiting papers one at a time, best first. Decide with a button or a key: S save, X skip, L later, U undo, J and K to move, O for the PDF, D for details. Owner only.
- **Reading** `/reading`: what you saved, unread first, with the projects you kept from briefs. Owner only.
- **Library** `/library`: every paper, with search and filters. Public. The owner also sees where each paper stands and can add one by its address.
- **A paper** `/paper/<arXiv id>`: the brief for everyone. The owner also gets why it was judged the way it was, the buttons to decide, related papers in the library, and the tools to analyse it again or toss it.
- **Settings** `/settings`: the interest profile, Telegram, Scholar Inbox, the browser extension, light or dark, and a small health panel. Owner only.
- **Sign in** `/login`: one password. A visitor sees the library and a small "Sign in" link.

The pages are rendered on the server. Public pages read only the `papers_public` view, which has no verdict and no relevance note in it. Every change goes through a server action that checks the owner's session itself.

The look lives in `app/styles/globals.css` (colours for light and dark as CSS variables) and `components/ui/` (Button, Card, Pill, Sheet and a few more). The theme follows the device unless you choose one in Settings.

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
- `TELEGRAM_BOT_TOKEN` is the bot's token from @BotFather (see Telegram)
- `SCHOLAR_INBOX_SYNC` and `SCHOLAR_INBOX_SHA_KEY` decide whether and as whom verdicts go back to Scholar Inbox (see Scholar Inbox)
- the local Chrome extension uses `EXTENSION_API_SECRET`
- `CRON_SECRET` opens `/api/jobs/process` and `/api/cron/daily` to the scheduled callers (see Processing)
- `ANTHROPIC_API_KEY` lets Claude read papers and write the relevance notes; `GEMINI_API_KEY` adds Gemini as a second reader; `ANALYSIS_PROVIDER=gemini` makes Gemini read new papers in place of Claude (see Reading)
- `APP_BASE_URL` must be the deployed URL in production so links in Telegram cards point to the right app

## Processing

A paper is read as soon as it is added: the routes that accept papers (the app,
the extension, the Gmail ingest) answer first and then work through the queue in
the same invocation. A job runs its steps in order (read the paper, judge its
relevance, send the report) and records each finished step, so a later attempt
continues where the earlier one stopped and never reads the same paper twice.

Two schedules catch what that leaves behind, such as a retry that comes due an
hour later or a worker that was cut off:

- The database heartbeat (`supabase/migrations/*_paper_worker_heartbeat.sql`)
  checks once a minute whether a job is due and only then calls
  `/api/jobs/process`. It needs two entries in Supabase Vault and does nothing
  until both exist:

  ```sql
  select vault.create_secret('https://<your-domain>/api/jobs/process', 'paper_worker_url');
  select vault.create_secret('<the value of CRON_SECRET>', 'paper_worker_secret');
  ```

- The daily Vercel cron in `vercel.json` calls the same endpoint as a backstop.

`/api/jobs/process` answers `202` at once and does the work after the response.

## Reading

A paper gets two results from two separate model calls:

- **The brief** says what the paper shows and how well it shows it. The model
  gets the PDF and nothing about you, so the brief is the same for every reader
  and is shown to visitors.
- **The relevance note** is the verdict: read, skim or skip, a score from 1 to 5
  for ordering, and the reason. The model gets your interest profile, the brief,
  and a shortlist of library papers that look related. Only the owner sees
  the note.

A PDF may have up to 80 MB. Claude takes a PDF inside a request only up to
about 24 MB, so a larger one is uploaded to Claude's file storage first, read
from there, and deleted again after the read. Gemini gets every PDF inside the
request and has not been tried on PDFs that large.

A paper's page shows the brief top to bottom:

- **Short summary** and **What it adds** to research.
- **Claims and evidence**, with where to check each one in the PDF, then how
  the method works, reasons for doubt and what to read in ten minutes.
- **Two projects worth trying**: the two with the most gain (scientific
  contribution, fun or practical use) for the least cost (time and money), each
  with an estimate of both. They are written without knowing who reads them,
  like the rest of the brief, and the owner can save one to the reading list.
- The links printed in the paper.

A switch at the top changes the summary, what the paper adds and the projects
between **Technical** and **Plain English**. The plain version says the same
thing with every specialist term explained or replaced. It is written in the
same model call, so switching costs nothing, and the choice is remembered on
the device. The rest is technical only. Briefs written before the plain
versions and the projects existed show the technical text until the paper is
analysed again.

The interest profile is a text you write in Settings. It is stored in the database (`app_settings`), never in the repository.
Saving a changed profile judges every paper that still waits for a verdict
again. That takes a few seconds per paper and reads no PDF a second time.

Title, authors and abstract come from the arXiv API, not from the model.

If the model declines to read a paper, the paper ends as `refused`. That state
is final: the queue does not try again.

Every model call is recorded in `paper_generation_runs` with its duration and
token counts. A read costs roughly 15 to 60 cents depending on the length of the
paper, a relevance note about 2 cents.

### More than one model

Claude reads new papers. For the owner, a paper's page has **Analyze again**
with a choice of model: Claude Opus 5.5 or Gemini 3.8 Flash. A model is
selectable when its API key is set.

- Every model gets the same instructions and writes the same brief format, so
  two analyses of one paper can be compared.
- A paper keeps one analysis per model (`paper_analyses`). Choosing a model
  that has analysed the paper before replaces that model's analysis; choosing
  another one adds an analysis and keeps the rest. **Analysis by** in the paper
  view switches between them.
- One analysis is the paper's primary one: the default model's when there is
  one, otherwise the first. Search, tags, the Telegram card and the relevance
  note use it. The relevance note is always written by Claude.
- Analyzing again sends no new card. If it fails, the paper keeps what it
  had and shows the error.
- Papers from before briefs existed keep their old summary as **Earlier
  summary** next to newer analyses. Gemini 2.5 Flash wrote it. Google retired
  that model on 1 December 2026, so it can no longer be chosen.
- The list of models is in `lib/analysis/models.ts`. When a provider retires a
  model, replace it there: Google answers some retired names with a cheaper
  model without saying so. The run log (`paper_generation_runs.model`) records
  the model that really answered.

### Papers read before briefs existed

`scripts/backfill-briefs.mjs` reads them through the Message Batches API, at
half the price of a live read. It also picks up papers whose brief has no
plain-English versions and no projects yet. Put `NEXT_PUBLIC_SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY` and `ANTHROPIC_API_KEY` of the library to work on
into an env file that is not committed (`.env*` is ignored), then:

```bash
node --experimental-strip-types --env-file=.env.backfill scripts/backfill-briefs.mjs plan
node --experimental-strip-types --env-file=.env.backfill scripts/backfill-briefs.mjs submit --limit 5
node --experimental-strip-types --env-file=.env.backfill scripts/backfill-briefs.mjs collect
```

`plan` lists the papers and the estimated cost and changes nothing. `submit`
sends them and remembers the batches in `.backfill/`. `collect` stores the
finished briefs and queues the papers you have not rated yet for a relevance
note. Backfilled papers are not announced in Telegram.

## Database

The schema lives in `supabase/migrations/` (see `supabase/README.md` for the workflow). It defines:

- `papers`
- `paper_processing_jobs`
- `gmail_ingested_messages`
- `saved_project_ideas`
- `paper_generation_runs`, one row per model call
- `app_settings`, which holds the interest profile, the Telegram connection and whether the Scholar Inbox sync is paused
- `scholar_inbox_sync`, one row per paper whose verdict is on its way to Scholar Inbox or has been sent
- `papers_public`, a view with the columns a visitor may see
- `telegram_updates`, the updates Telegram has delivered, so that none is handled twice
- login rate-limit/audit tables
- `admin_audit_events`, an append-only log of what the owner and the queue did

## Telegram

A verdict is one of two decisions, **Save** or **Skip**. **Later** leaves the
paper undecided and takes it out of the queue for seven days. `lib/verdicts.ts`
is the only place that writes a verdict, for the web app, the extension and
the bot. The four ratings the browser extension still offers are kept next
to it: "Save" and "Reading stack" save, "Toss" skips, and a paper rated
"Maybe" waits for a decision.

Setting it up:

1. Create a bot with @BotFather in Telegram and put its token into
   `TELEGRAM_BOT_TOKEN` (Production only), then deploy.
2. Sign in, open Settings and press **Connect Telegram**. The app
   points the bot at `/api/telegram/webhook` and shows a link to the bot.
3. Open the link and press Start. The link carries a code that works once, for
   15 minutes. From then on the bot talks to that chat and to no other.

What arrives:

- **A card per paper**, minutes after it was added: the label and score, why it
  matters to you, the short summary, one piece of evidence and one doubt, with
  the buttons Save, Skip, Later, Details, Plain English, PDF and Open. A tap
  collapses the card to one line with Undo and Next. Between 22:00 and 07:00
  (Zurich) cards arrive without a sound.
- **Likely skips together.** A paper Claude would skip gets no card. Once a day
  (`/api/cron/daily`, 16:00 UTC) the new ones arrive as one list with a single
  "Skip all" button, which skips exactly the papers that list names. A list
  names at most twelve; the rest come with the next one. A paper you rated
  "Maybe" in the browser extension is never part of a list.
- **Nothing else unasked.** Papers that were waiting before the chat was
  connected only come up when you ask.

What you can send:

- `/next`: the waiting paper with the highest score, the oldest first among
  equals
- `/skips`: the waiting likely skips in one list, twelve at a time
- `/status`: how many papers wait, are saved, skipped or put off
- an arXiv or Scholar Inbox link, or a bare arXiv number: the paper is added
  and saved, and its card follows when it has been read

The webhook answers 401 unless the request carries the secret Telegram was
given at registration (derived from the bot token, so there is no second
secret to store). Messages and button presses from any other chat are ignored
without an answer. An update that Telegram delivers twice is handled once.
Verdicts given with "Skip all" are marked as such (`telegram_bulk`).

If Telegram refuses a card, the paper's job ends as failed with Telegram's
reason; the paper itself stays readable and comes up on `/next` and on the
Triage screen. While no chat is connected, new papers are not
announced anywhere: they wait in the app. A button press that fails halfway
is not repeated by itself: the card stays as it was, and a second tap does it.

Report emails are no longer sent. A rating link from an old report email
opens a page that says so and leads to the paper.

## Scholar Inbox

A verdict you give for a single paper goes back to Scholar Inbox, so its
recommendations learn from it: Save becomes a thumbs-up, Skip a thumbs-down,
and taking a verdict back removes the rating. "Later" sends nothing, and
neither does "Skip all" on the list of likely skips.

- **Ten minutes.** A rating is sent ten minutes after the verdict. Undo
  within that time and Scholar Inbox never hears of it.
- **The mode** is `SCHOLAR_INBOX_SYNC`: `off`, `dry_run` or `on`. A dry run
  records each rating it would send and sends none. An empty value means
  `dry_run`; a value that is none of the three means `off`.
- **Where it runs.** Only the production deployment works through the queue.
  A preview deployment never does, and the app on your own machine only when
  `SCHOLAR_INBOX_SYNC` is set there. A copy of the app that shares the live
  database but not its settings could otherwise settle a rating its own way,
  and the live site would never send it. Verdicts given on such a copy are
  still noted and sent by the live site.
- **The login key** is `SCHOLAR_INBOX_SHA_KEY`: the `sha_key` from a link in
  a digest email, or the whole link. Set it in Vercel for Production only.
  It is a credential: the app reads it from the environment and never stores
  or logs it. With the key, a dry run also looks each paper up, which reads
  from Scholar Inbox and changes nothing there.
- **Finding the paper.** A paper from a digest is found through the digest's
  own reference. A paper added by hand is searched for by title and accepted
  only with the same arXiv id, or exactly the same title. Until it is found
  it is looked for again for a week, then marked "Not found".
- **When it fails.** A failed rating is tried again later. Five failed
  requests in a row, or a login key that is turned down, pause the sync and
  send one Telegram message. Verdicts are kept and go out after "Resume
  sending" on the profile page. A verdict never waits for Scholar Inbox.
- **Where to see it.** The profile page shows the mode, what waits, what was
  sent and what failed, with "Try again" for single papers. A paper's detail
  view carries a chip such as "Sends in 8 min" or "Synced".
- **Earlier verdicts** are sent only when you press the button for them on
  the profile page.
- **Toss** deletes the paper and counts as a thumbs-down. The rating is kept
  without the paper and sent ten minutes later like any other. A toss cannot
  be undone, so the ten minutes do not take it back. Where Scholar Inbox
  already has your thumbs-down, nothing is sent.

The app talks to the endpoints Scholar Inbox's own website uses, signed in
with your key. They are not a published API and can change. All of it sits
behind one interface in `lib/scholar-inbox/client.ts`, so another transport
(Scholar Inbox's official API, if it accepts ratings) can replace it.

## Gmail Ingest

Copy `scripts/google_apps_script.gs` into Google Apps Script, set:

- `PAPER_LIBRARY_WEBHOOK` to `https://your-domain/api/ingest/scholar-email`
- `PAPER_LIBRARY_SECRET` to the same value as `EMAIL_INGEST_SECRET`

The script logs sanitized diagnostics and labels processed threads so failed webhook calls can be retried.
By default `MARK_READ_ON_SUCCESS` is `true`, so Gmail threads are marked read only after the webhook returns 2xx.

Give the script a time-driven trigger. How often it runs is the longest a new digest waits before its papers are read; every 10 minutes is a good setting.

## Chrome Extension

The unpacked extension lives in `chrome-extension/`. Set `EXTENSION_API_SECRET`,
load that folder through `chrome://extensions` with Developer mode enabled, then
save your deployed app URL and the same secret in the extension options.

It tries to show a right-edge **Sieve** button on arXiv pages and also includes a
toolbar popup fallback for Chrome PDF viewer pages.

## Intentional Non-Features

- Native iPhone/Apple Watch notifications are deferred: Telegram delivers the cards to phone and watch.

## Quality Checks

```bash
npm run lint
npm run typecheck
npm test
```

`npm test` builds the app, then runs the unit tests and the HTTP smoke tests in `tests/`. The smoke tests call the real Next API routes without Supabase credentials on purpose, to verify auth boundaries and configuration failures.

The database checks (migration replay, pgTAP tests, generated types) need Docker and are described in `supabase/README.md`. CI runs all of the above on every pull request.

## Why It Exists

Scholar alerts are easy to ignore because each email is a tiny decision tax. ArXiv Sieve turns that stream into a queue, extracts the useful parts, and makes triage fast enough that reading actually happens.
