-- A paper now gets two results instead of one summary:
--   brief      what the paper says and how well it shows it; the same for
--              every reader, so it may be shown publicly
--   relevance  how much the paper matters to the owner of this library,
--              judged against their interest profile; private
-- The older summary_* columns stay until every paper has a brief.

alter table public.papers
  add column if not exists brief jsonb,
  add column if not exists brief_prompt_version text,
  add column if not exists tags text[] not null default '{}',
  add column if not exists relevance jsonb,
  add column if not exists relevance_label text,
  add column if not exists relevance_score smallint,
  add column if not exists relevance_profile_version integer;

comment on column public.papers.brief is
  'What the paper says, written without knowledge of the reader. Public.';
comment on column public.papers.relevance is
  'How much the paper matters to the owner, with the reason. Private.';
comment on column public.papers.relevance_profile_version is
  'Version of the interest profile the relevance was judged against.';

alter table public.papers
  drop constraint if exists papers_relevance_label_check,
  add constraint papers_relevance_label_check
    check (relevance_label is null or relevance_label in ('read', 'skim', 'skip')),
  drop constraint if exists papers_relevance_score_check,
  add constraint papers_relevance_score_check
    check (relevance_score is null or relevance_score between 1 and 5);

-- 'refused': the model declined to read the paper. Unlike 'failed' it is
-- final; adding the paper again does not start another attempt.
alter table public.papers
  drop constraint if exists papers_processing_status_check,
  add constraint papers_processing_status_check
    check (
      processing_status in ('pending', 'processing', 'completed', 'failed', 'refused')
    );

-- A job either handles a paper from the start ('process') or only judges an
-- already read paper against a changed interest profile ('rescore').
alter table public.paper_processing_jobs
  add column if not exists kind text not null default 'process';

alter table public.paper_processing_jobs
  drop constraint if exists paper_processing_jobs_kind_check,
  add constraint paper_processing_jobs_kind_check
    check (kind in ('process', 'rescore'));

-- Every model call is recorded with what it cost.
alter table public.paper_generation_runs
  add column if not exists step text,
  add column if not exists stop_reason text,
  add column if not exists input_tokens integer,
  add column if not exists output_tokens integer,
  add column if not exists cache_read_input_tokens integer,
  add column if not exists cache_creation_input_tokens integer;

alter table public.paper_generation_runs
  drop constraint if exists paper_generation_runs_status_check,
  add constraint paper_generation_runs_status_check
    check (status in ('completed', 'failed', 'refused'));

-- Settings the owner edits in the app. The interest profile is the first.
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

revoke all privileges on table public.app_settings from anon, authenticated;
grant select, insert, update, delete on table public.app_settings to service_role;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'app_settings'
      and policyname = 'Deny direct client access'
  ) then
    create policy "Deny direct client access" on public.app_settings
      for all to anon, authenticated using (false) with check (false);
  end if;
end
$$;

-- The columns a visitor who is not signed in may see. Server code reads the
-- library for visitors through this view, so a private column added to
-- papers later is not exposed by accident. The verdict (rating) is public
-- today and is listed for that reason.
create or replace view public.papers_public
with (security_invoker = true) as
select
  id,
  arxiv_id,
  url,
  title,
  authors,
  abstract,
  brief,
  tags,
  summary_overview,
  summary_overview_easy,
  summary_overview_caveman,
  summary_contributions,
  summary_contributions_easy,
  summary_contributions_caveman,
  summary_prior_work_delta,
  summary_prior_work_delta_easy,
  summary_prior_work_delta_caveman,
  summary_project_ideas,
  rating,
  processing_status,
  processing_model,
  created_at
from public.papers;

-- New relations get every privilege for service_role by default; the view is
-- for reading only.
revoke all privileges on table public.papers_public
  from anon, authenticated, service_role;
grant select on table public.papers_public to service_role;
