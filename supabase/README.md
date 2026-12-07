# Database workflow

The files in `migrations/` are the source of truth for the schema. Do not change
the schema in the production Table Editor or SQL Editor: write a migration, test
it locally, review it, then apply it.

## History

The production project predates migration tracking. Its schema was inspected on
2026-08-02 and captured in `20260802124237_baseline_existing_schema.sql`, which
is safe to apply to the populated database (guarded `if not exists`, no rows
rewritten). Both 2026-08-02 migrations are recorded in production's migration
history under the same versions as the files here.

Check that local files and the remote history agree before adding a migration:

```bash
npx supabase link --project-ref your-project-ref
npx supabase migration list
```

Never run `supabase db reset --linked`: it destroys the remote data.

## Changing the schema

```bash
npx supabase migration new descriptive_change_name
npx supabase db reset            # replays every migration locally
npx supabase db push --dry-run   # shows what would be applied remotely
npx supabase db push
```

Commit the migration together with the code that needs it, and regenerate the
types (`npm run db:types`).

## Local verification

Docker must be running. Replaying every migration from an empty database is the
main reproducibility check:

```bash
npx supabase start
npx supabase db reset
npx supabase test db
npx supabase db lint --local --schema public --level warning --fail-on error
npm run db:types:check
npx supabase stop
```

The `Database` CI job runs the same sequence on every pull request, so a
migration that does not replay, a failing pgTAP test, a schema lint error or
stale generated types blocks the merge.

No seed data is configured.
