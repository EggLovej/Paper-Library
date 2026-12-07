-- Baseline for the existing ArXiv Sieve production schema.
--
-- Every table creation is guarded so this migration can be applied to the
-- already-populated Supabase project as well as to a fresh local database.
-- The live schema was inspected and this migration was applied on 2026-08-02.

create table if not exists public.papers (
  id uuid primary key default gen_random_uuid(),
  arxiv_id text not null unique,
  url text not null,
  title text,
  authors text[],
  abstract text,
  summary_overview text,
  summary_contributions text,
  summary_prior_work_delta text,
  summary_project_ideas text[],
  rating text,
  processing_status text not null default 'pending',
  processing_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  source text,
  source_paper_id text,
  source_message_id text,
  processing_model text,
  report_email_sent_at timestamptz,
  report_email_error text,
  summary_overview_easy text,
  summary_overview_caveman text,
  summary_contributions_easy text,
  summary_contributions_caveman text,
  summary_prior_work_delta_easy text,
  summary_prior_work_delta_caveman text,
  constraint papers_rating_check
    check (
      rating is null
      or rating in ('interested', 'maybe', 'not_interested', 'read_later')
    ),
  constraint papers_processing_status_check
    check (processing_status in ('pending', 'processing', 'completed', 'failed'))
);

create unique index if not exists papers_source_unique
on public.papers (source, source_paper_id)
where source is not null and source_paper_id is not null;

create table if not exists public.gmail_ingested_messages (
  id uuid primary key default gen_random_uuid(),
  gmail_message_id text not null unique,
  thread_id text,
  subject text,
  sender text,
  received_at timestamptz,
  status text not null default 'processing'
    constraint gmail_ingested_messages_status_check
    check (status in ('processing', 'completed', 'failed')),
  paper_urls text[] not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists gmail_ingested_messages_status_idx
on public.gmail_ingested_messages (status, received_at);

create table if not exists public.paper_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.papers(id) on delete cascade,
  arxiv_id text not null,
  status text not null default 'pending'
    constraint paper_processing_jobs_status_check
    check (status in ('pending', 'processing', 'completed', 'failed')),
  attempts integer not null default 0,
  max_attempts integer not null default 4,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paper_processing_jobs_attempts_nonnegative_check
    check (attempts >= 0),
  constraint paper_processing_jobs_max_attempts_positive_check
    check (max_attempts > 0)
);

alter table public.paper_processing_jobs
alter column max_attempts set default 4;

create index if not exists paper_processing_jobs_ready_idx
on public.paper_processing_jobs (status, run_after, created_at);

create unique index if not exists paper_processing_jobs_active_paper_unique
on public.paper_processing_jobs (paper_id)
where status in ('pending', 'processing');

create table if not exists public.paper_generation_runs (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.papers(id) on delete cascade,
  arxiv_id text not null,
  model text not null,
  prompt_version text not null,
  prompt_text text not null,
  output jsonb,
  latency_ms integer,
  status text not null
    constraint paper_generation_runs_status_check
    check (status in ('completed', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  constraint paper_generation_runs_latency_nonnegative_check
    check (latency_ms is null or latency_ms >= 0)
);

create index if not exists paper_generation_runs_paper_created_idx
on public.paper_generation_runs (paper_id, created_at desc);

create index if not exists paper_generation_runs_status_created_idx
on public.paper_generation_runs (status, created_at desc);

create table if not exists public.saved_project_ideas (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.papers(id) on delete cascade,
  idea_text text not null,
  status text not null default 'saved'
    constraint saved_project_ideas_status_check
    check (status in ('saved', 'thinking', 'building', 'done', 'archived')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists saved_project_ideas_paper_text_unique
on public.saved_project_ideas (paper_id, idea_text);

create index if not exists saved_project_ideas_created_idx
on public.saved_project_ideas (created_at desc);

create table if not exists public.admin_login_attempts (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  success boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists admin_login_attempts_identifier_created_idx
on public.admin_login_attempts (identifier, created_at desc);

create table if not exists public.admin_audit_events (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  resource_type text,
  resource_id text,
  metadata jsonb not null default '{}'::jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_events_created_idx
on public.admin_audit_events (created_at desc);

create index if not exists admin_audit_events_action_created_idx
on public.admin_audit_events (action, created_at desc);

-- Add the new numeric invariants when adopting this baseline on the existing
-- project. CREATE TABLE IF NOT EXISTS does not alter a table that already exists.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.paper_processing_jobs'::regclass
      and conname = 'paper_processing_jobs_attempts_nonnegative_check'
  ) then
    alter table public.paper_processing_jobs
      add constraint paper_processing_jobs_attempts_nonnegative_check
      check (attempts >= 0) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.paper_processing_jobs'::regclass
      and conname = 'paper_processing_jobs_max_attempts_positive_check'
  ) then
    alter table public.paper_processing_jobs
      add constraint paper_processing_jobs_max_attempts_positive_check
      check (max_attempts > 0) not valid;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.paper_generation_runs'::regclass
      and conname = 'paper_generation_runs_latency_nonnegative_check'
  ) then
    alter table public.paper_generation_runs
      add constraint paper_generation_runs_latency_nonnegative_check
      check (latency_ms is null or latency_ms >= 0) not valid;
  end if;
end
$$;

alter table public.paper_processing_jobs
  validate constraint paper_processing_jobs_attempts_nonnegative_check;
alter table public.paper_processing_jobs
  validate constraint paper_processing_jobs_max_attempts_positive_check;
alter table public.paper_generation_runs
  validate constraint paper_generation_runs_latency_nonnegative_check;

-- The browser never talks to Supabase directly. All reads and writes go through
-- server routes using the server-only secret key, so direct Data API access is
-- denied for both public client roles.
alter table public.papers enable row level security;
alter table public.paper_processing_jobs enable row level security;
alter table public.paper_generation_runs enable row level security;
alter table public.gmail_ingested_messages enable row level security;
alter table public.saved_project_ideas enable row level security;
alter table public.admin_login_attempts enable row level security;
alter table public.admin_audit_events enable row level security;

revoke all privileges on table
  public.papers,
  public.paper_processing_jobs,
  public.paper_generation_runs,
  public.gmail_ingested_messages,
  public.saved_project_ideas,
  public.admin_login_attempts,
  public.admin_audit_events
from anon, authenticated;

grant select, insert, update, delete on table
  public.papers,
  public.paper_processing_jobs,
  public.paper_generation_runs,
  public.gmail_ingested_messages,
  public.saved_project_ideas,
  public.admin_login_attempts,
  public.admin_audit_events
to service_role;

do $$
declare
  application_table text;
begin
  foreach application_table in array array[
    'papers',
    'paper_processing_jobs',
    'paper_generation_runs',
    'gmail_ingested_messages',
    'saved_project_ideas',
    'admin_login_attempts',
    'admin_audit_events'
  ]
  loop
    if not exists (
      select 1
      from pg_policies
      where schemaname = 'public'
        and tablename = application_table
        and policyname = 'Deny direct client access'
    ) then
      execute format(
        'create policy %I on public.%I for all to anon, authenticated using (false) with check (false)',
        'Deny direct client access',
        application_table
      );
    end if;
  end loop;
end
$$;

-- Keep future tables server-only unless a later migration explicitly exposes
-- one with both grants and a suitable RLS policy.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to service_role;
