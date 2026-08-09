# Engineering TODO

This backlog captures the highest-value engineering improvements identified in
the repository review. Complete the correctness and security work before the
maintainability and polish items.

## P0 — Correctness and production safety

### Make paper processing fully lease-fenced and idempotent

- [x] Pass the job's `claim_token` through the complete processing workflow.
- [x] Require the active claim when writing generated paper data or processing
      status; a worker that has lost its lease must not update the paper.
- [x] Check lease ownership immediately before every irreversible external side
      effect, especially report-email delivery.
- [x] Add idempotency protection for report emails so a retry or stale worker
      cannot send the same report twice.
- [x] Decide how generation-run records from workers that lose their lease are
      represented without making them look like the accepted production result.

Acceptance criteria:

- A stale worker cannot overwrite output produced by the current worker.
- Losing a lease before or during completion cannot produce a duplicate email.
- Automated tests simulate two workers, lease expiry, stale completion, and a
  failure between paper persistence and job finalization.

Relevant files:

- `lib/jobs/paper-processing-jobs.ts`
- `lib/paper-processing.ts`
- `lib/email/paper-report.ts`
- `supabase/migrations/`

### Make related database state transitions atomic

- [x] Move paper creation plus job enqueueing into one transaction or database
      function.
- [x] Move manual retry/reprocess job creation plus paper-status updates into one
      transaction or database function.
- [x] Atomically transition the job and paper on retryable and terminal failures.
- [x] Define recovery/reconciliation behavior for failures involving external
      systems that cannot participate in a database transaction.
- [x] Preserve idempotency when requests are retried after an ambiguous timeout.

Acceptance criteria:

- There is no reachable state where a new pending paper has no active job.
- Job and paper status cannot disagree after retry, reprocess, completion, or
  terminal failure.
- Transactional behavior is covered by executable database tests, including
  injected failures and concurrent requests.

Relevant files:

- `lib/papers/submit-paper.ts`
- `lib/papers/queue-paper-processing.ts`
- `lib/jobs/paper-processing-jobs.ts`
- `supabase/migrations/`
- `supabase/tests/`

### Replace state-changing email GET links

- [x] Make `GET /api/papers/[id]/rate` non-mutating and render a confirmation
      page instead.
- [x] Apply the rating only through `POST` after explicit user confirmation.
- [x] Add expiry information to rating-action tokens.
- [x] Add a nonce or persisted one-time-use record where replay protection is
      required.
- [x] Remove fallback secret reuse; rating actions must use a dedicated
      `EMAIL_ACTION_SECRET`.
- [x] Document token lifetime, replay behavior, and secret rotation.

Acceptance criteria:

- Link scanners and preview crawlers cannot change a rating by following a URL.
- Expired, malformed, and replayed tokens are rejected and tested.
- Valid links still provide a low-friction mobile email flow.

Relevant files:

- `app/api/papers/[id]/rate/route.ts`
- `lib/rating-action-tokens.ts`
- `lib/email/paper-report.ts`

## P1 — API, data, and operational robustness

### Introduce generated Supabase database types

- [x] Generate and commit TypeScript types from the migration-defined schema.
- [x] Parameterize the server Supabase client with the generated `Database`
      type.
- [x] Replace handwritten row declarations and broad result assertions where
      generated table or view types are available.
- [x] Remove `.select("*")` from API contracts and select explicit fields.
- [x] Add a repeatable type-generation or schema-drift check to CI.

Acceptance criteria:

- Renaming or changing a referenced database column produces a compile-time or
  CI failure.
- Public and curator-only response fields remain explicit and reviewable.

Relevant files:

- `lib/supabase/server.ts`
- `app/api/`
- `lib/jobs/`
- `lib/papers/`

### Add pagination and server-side latest-job selection

- [x] Paginate the paper and saved-project APIs with deterministic cursors or a
      documented bounded page strategy.
- [x] Return the latest job per paper from SQL rather than loading every matching
      historical job and reducing it in application memory.
- [x] Keep filtering and sorting semantics correct when data spans pages.
- [x] Add indexes and query-plan checks for the chosen access patterns.
- [x] Test behavior beyond the configured API row limit and with substantial job
      history per paper.

Acceptance criteria:

- Initial response size and database work are bounded independently of total
  library and job-history size.
- Every returned paper has the correct latest job under concurrent inserts.

Relevant files:

- `app/api/papers/route.ts`
- `app/api/projects/route.ts`
- `components/paper-library/paper-library-client.tsx`
- `components/paper-library/use-saved-projects.ts`
- `supabase/migrations/`

### Harden external requests and resource handling

- [x] Add explicit timeouts and cancellation for arXiv, Scholar Inbox, Gemini,
      and Resend requests.
- [x] Validate PDF content type and enforce a maximum download size before
      buffering/base64 encoding it.
- [x] Bound Scholar Inbox response sizes and recursive JSON traversal.
- [x] Classify timeout, size-limit, upstream-client, and upstream-server errors
      consistently as retryable or permanent.
- [x] Avoid returning raw database or upstream error messages from public API
      responses; retain sanitized diagnostic detail in server logs/audit data.

Acceptance criteria:

- Slow or oversized upstream responses cannot exhaust a function's time or
  memory budget.
- Clients receive stable error codes/messages without infrastructure details.
- Timeout and size-limit behavior is covered by deterministic tests.

Relevant files:

- `lib/paper-processing.ts`
- `lib/scholar-inbox.ts`
- `lib/email/paper-report.ts`
- `app/api/`

## P1 — Test and delivery enforcement

### Add a normal continuous-integration workflow

- [x] Run lint, strict TypeScript, the production build, application tests, and
      Playwright tests for every relevant pull request.
- [x] Replay Supabase migrations from an empty local database and execute the
      pgTAP tests in CI.
- [x] Keep the paid/networked summary-quality evaluation as a separate,
      path-filtered job.
- [x] Cache dependencies without allowing cache state to hide missing build
      inputs.
- [x] Add branch protection so required deterministic checks cannot be skipped.

Acceptance criteria:

- Every documented deterministic quality check is represented by a required CI
  job.
- Migration or pgTAP failures block a pull request.
- The regular CI suite does not require production service credentials.

Relevant files:

- `.github/workflows/`
- `package.json`
- `playwright.config.ts`
- `supabase/tests/`

### Replace structural tests with behavioral tests

- [x] Remove tests that only regex source files for expected implementation text.
- [x] Test generation-run recording and audit events by executing the relevant
      behavior through controlled collaborators.
- [x] Add a real local-database integration test covering ingest, submission,
      claim, processing result persistence, job finalization, and audit history.
- [x] Add failure-path tests for partial database failures, concurrent enqueueing,
      lost leases, duplicate delivery, invalid/expired action tokens, and upstream
      timeouts.
- [x] Retain the existing browser accessibility and responsive-layout coverage.

Acceptance criteria:

- Tests fail when behavior breaks even if function names and source strings stay
  unchanged.
- Critical queue invariants are tested at the database and application boundary,
  not only as pure policies or migration-text assertions.

Relevant files:

- `tests/api-smoke.test.mjs`
- `tests/ingest-processing-report.test.mjs`
- `tests/paper-processing-queue.test.mjs`
- `tests/browser/`
- `supabase/tests/`

## P2 — Maintainability

### Split the large frontend orchestration modules

- [x] Decompose `PaperLibraryClient` into bounded feature controllers/hooks for
      paper queries, mutations, processing controls, filters/navigation, and
      dossier state.
- [x] Split `ActivityView` into event normalization, audit-event presentation,
      filtering, summary/insight panels, and reusable display components.
- [x] Move pure activity and selector logic into framework-independent modules
      with focused unit tests.
- [x] Centralize repeated fetch/JSON/error handling without hiding endpoint
      contracts behind an overly generic abstraction.
- [x] Keep state ownership explicit and avoid duplicating server data across
      multiple unsynchronized state containers.

Acceptance criteria:

- No replacement module becomes another general-purpose god object.
- Pure transformations are testable without rendering React.
- Existing browser behavior and accessibility tests continue to pass.

Relevant files:

- `components/paper-library/paper-library-client.tsx`
- `components/paper-library/activity-view.tsx`
- `components/paper-library/paper-detail-panel.tsx`
- `components/paper-library/use-*.ts`

### Split and simplify the evaluation runner

- [x] Separate fixed-dataset generation, recent-run loading, judge execution,
      threshold evaluation, artifact writing, and MLflow reporting.
- [x] Define typed data contracts for evaluation rows and configuration.
- [x] Add tests around orchestration failures, candidate reuse, partial judge
      failures, and artifact compatibility.
- [x] Document the limitations of a five-paper, LLM-as-judge gate and the process
      for adding human-reviewed calibration data.

Acceptance criteria:

- Each evaluation stage can be tested independently without network access.
- Artifact schema changes are explicit and compatibility-tested.

Relevant files:

- `evals/run_summary_eval.py`
- `evals/summary_eval_core.py`
- `evals/test_summary_eval_core.py`
- `evals/README.md`

## P2 — Repository hygiene and reproducibility

### Restore a clean, reviewable Git state

- [x] Reconcile local `main` with `origin/main` without losing current work.
- [x] Separate the existing working tree into coherent commits by concern.
- [x] Use precise commit messages and correct existing documentation/copy typos
      when touched.
- [x] Confirm generated artifacts, secrets, local databases, caches, and test
      output remain ignored.
- [x] End with a clean working tree and a branch that can be reviewed or merged
      normally.

Acceptance criteria:

- Each commit builds and represents one understandable change or tightly coupled
  change set.
- `git status` is clean after all intended changes are committed.
- The remote branch contains the schema, tests, and operational improvements that
  are intended to be part of the submitted project.

### Make builds independent of live font downloads

- [ ] Self-host the required font files or use a reliable system-font fallback
      that does not require build-time network access.
- [ ] Verify a clean production build with outbound network access disabled.
- [ ] Document any remaining required network inputs for deterministic checks.

Acceptance criteria:

- `npm run build` and `npm run test:browser` pass in a clean offline CI
  environment after dependencies are installed.

Relevant files:

- `app/layout.tsx`
- `app/styles/globals.css`

## Final completion gate

- [ ] `npm run lint`
- [ ] `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`
- [ ] `npm test`
- [ ] `npm run test:browser`
- [ ] `npm run test:eval`
- [ ] Replay all Supabase migrations from an empty database.
- [ ] Run all pgTAP tests.
- [ ] `git diff --check`
- [ ] Confirm the working tree is clean and required CI checks pass.
