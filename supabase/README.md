# Database workflow

The files in `migrations/` are the source of truth for the application schema.
Do not make schema changes directly in the production Table Editor or SQL
Editor. Generate a migration, review it, test it locally, and then push it.

## Existing production project

The production project predates migration tracking. Its schema was inspected on
2026-08-02 before `20260802124237_baseline_existing_schema.sql` was applied. The
baseline is intentionally safe to apply to that populated database:

- table and index creation is guarded with `if not exists`;
- no rows are deleted or rewritten;
- existing foreign keys, enum-like checks, and unique constraints are retained;
- three compatible numeric checks are added and validated;
- direct `anon` and `authenticated` table access is explicitly denied;
- the server-side `service_role` retains the four DML privileges used by the app.

The baseline was applied on 2026-08-02 as remote migration
`20260802124237_baseline_existing_schema`. Verify that local and remote history
remain aligned before pushing future migrations:

```bash
npx supabase link --project-ref your-project-ref
npx supabase migration list
```

Do not use `supabase db reset --linked`; it destroys remote data.

## Daily schema changes

```bash
npx supabase migration new descriptive_change_name
npx supabase db reset
npx supabase db push --dry-run
npx supabase db push
```

Commit the generated migration with the application change that requires it.

## Local verification

Docker must be running. Replaying every migration from an empty database is the
primary reproducibility check:

```bash
npx supabase start
npx supabase db reset
npx supabase test db
npx supabase db lint --local --schema public --level warning --fail-on error
npm run db:types:check
npx supabase stop
```

No seed data is configured because the application does not currently ship a
sanitized development dataset.

The `Database` CI job executes this sequence on a fresh GitHub-hosted runner, so
any migration replay, pgTAP assertion, schema lint, or generated-type drift
failure blocks the aggregate deterministic check.
