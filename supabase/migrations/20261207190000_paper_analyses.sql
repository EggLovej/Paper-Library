-- A paper can be analysed by more than one model. Every analysis is a brief in
-- the same format, kept once per paper and model, so they can be compared.
--
-- One of them is the paper's primary analysis: the one the library shows
-- first, searches, tags by and judges for relevance. It is also stored on the
-- paper itself (papers.brief, papers.processing_model), where the rest of the
-- app reads it.

create table if not exists public.paper_analyses (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.papers (id) on delete cascade,
  model text not null,
  brief jsonb not null,
  prompt_version text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paper_analyses_paper_model_key unique (paper_id, model)
);

comment on table public.paper_analyses is
  'One brief per paper and model. Written without knowledge of the reader, so every column is public.';

alter table public.paper_analyses enable row level security;

revoke all privileges on table public.paper_analyses from anon, authenticated;
grant select, insert, update, delete on table public.paper_analyses to service_role;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'paper_analyses'
      and policyname = 'Deny direct client access'
  ) then
    create policy "Deny direct client access" on public.paper_analyses
      for all to anon, authenticated using (false) with check (false);
  end if;
end
$$;

-- Briefs that exist already become the first analysis of their paper.
insert into public.paper_analyses (paper_id, model, brief, prompt_version)
select id, processing_model, brief, coalesce(brief_prompt_version, 'unknown')
from public.papers
where brief is not null
  and processing_model is not null
on conflict (paper_id, model) do nothing;

-- The model a job should use. Empty means the default at the time it runs.
alter table public.paper_processing_jobs
  add column if not exists model text;

-- 'analyze': read an already known paper again with a chosen model. Unlike
-- 'process' it sends no report.
alter table public.paper_processing_jobs
  drop constraint if exists paper_processing_jobs_kind_check,
  add constraint paper_processing_jobs_kind_check
    check (kind in ('process', 'rescore', 'analyze'));

-- Stores one model's analysis of a paper, replacing an earlier one by the
-- same model, and says whether it became the paper's primary analysis. It
-- does when the caller asks for it (the default model), when the paper has no
-- brief yet, or when it replaces the primary analysis's own model. Both
-- writes happen together, so a paid read is never half stored.
create or replace function public.store_paper_analysis(
  p_paper_id uuid,
  p_model text,
  p_brief jsonb,
  p_prompt_version text,
  p_tags text[],
  p_prefer_primary boolean
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_current_model text;
  v_has_brief boolean;
  v_primary boolean;
begin
  select processing_model, brief is not null
  into v_current_model, v_has_brief
  from public.papers
  where id = p_paper_id
  for update;

  if not found then
    raise exception 'paper % does not exist', p_paper_id
      using errcode = 'no_data_found';
  end if;

  -- A brief that was written straight onto the paper, without passing through
  -- here, is kept as its model's analysis before anything can replace it.
  insert into public.paper_analyses (paper_id, model, brief, prompt_version)
  select id, processing_model, brief, coalesce(brief_prompt_version, 'unknown')
  from public.papers
  where id = p_paper_id
    and brief is not null
    and processing_model is not null
  on conflict (paper_id, model) do nothing;

  insert into public.paper_analyses (paper_id, model, brief, prompt_version)
  values (p_paper_id, p_model, p_brief, p_prompt_version)
  on conflict (paper_id, model) do update
    set brief = excluded.brief,
        prompt_version = excluded.prompt_version,
        updated_at = now();

  v_primary := coalesce(p_prefer_primary, false)
    or not v_has_brief
    or v_current_model is not distinct from p_model;

  if v_primary then
    update public.papers
    set brief = p_brief,
        brief_prompt_version = p_prompt_version,
        tags = coalesce(p_tags, '{}'),
        -- The relevance was judged on an earlier brief, if at all.
        relevance = null,
        relevance_label = null,
        relevance_score = null,
        relevance_profile_version = null,
        processing_model = p_model,
        processing_status = 'completed',
        processing_error = null,
        updated_at = now()
    where id = p_paper_id;
  else
    update public.papers
    set processing_status = 'completed',
        processing_error = null,
        updated_at = now()
    where id = p_paper_id;
  end if;

  return v_primary;
end;
$$;

revoke execute on function public.store_paper_analysis(uuid, text, jsonb, text, text[], boolean)
  from public, anon, authenticated;
grant execute on function public.store_paper_analysis(uuid, text, jsonb, text, text[], boolean)
  to service_role;

-- The same function as before with one change: when a job runs out of
-- attempts because its worker died, a paper that already has something to
-- show is not marked as failed.
create or replace function public.claim_next_paper_processing_job(
  p_stale_before timestamptz
)
returns table (
  job_id uuid,
  paper_id uuid,
  arxiv_id text,
  attempts integer,
  max_attempts integer,
  locked_at timestamptz,
  claim_token uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed_at timestamptz := clock_timestamp();
begin
  -- A crashed worker has already consumed its attempt. Exhausted stale jobs
  -- and legacy pending jobs at their limit are terminal.
  with terminalized_jobs as (
    update public.paper_processing_jobs as jobs
    set
      status = 'failed',
      locked_at = null,
      claim_token = null,
      completed_at = claimed_at,
      last_error = coalesce(
        jobs.last_error,
        'Processing lease expired after the final attempt.'
      ),
      updated_at = claimed_at
    where
      jobs.attempts >= jobs.max_attempts
      and (
        jobs.status = 'pending'
        or (
          jobs.status = 'processing'
          and jobs.locked_at < p_stale_before
        )
      )
    returning jobs.paper_id, jobs.last_error
  )
  -- A paper that was read before stays readable: only the error is noted.
  update public.papers as papers
  set
    processing_status = case
      when papers.brief is not null or papers.summary_overview is not null
        then 'completed'
      else 'failed'
    end,
    processing_error = terminalized_jobs.last_error,
    updated_at = claimed_at
  from terminalized_jobs
  where papers.id = terminalized_jobs.paper_id;

  -- Non-exhausted stale jobs become immediately claimable again. Keeping the
  -- incremented attempt count ensures repeated worker crashes still terminate.
  with recovered_jobs as (
    update public.paper_processing_jobs as jobs
    set
      status = 'pending',
      run_after = claimed_at,
      locked_at = null,
      claim_token = null,
      completed_at = null,
      last_error = coalesce(
        jobs.last_error,
        'Processing lease expired before completion.'
      ),
      updated_at = claimed_at
    where
      jobs.status = 'processing'
      and jobs.locked_at < p_stale_before
      and jobs.attempts < jobs.max_attempts
    returning jobs.paper_id, jobs.last_error
  )
  update public.papers as papers
  set
    processing_status = 'pending',
    processing_error = recovered_jobs.last_error,
    updated_at = claimed_at
  from recovered_jobs
  where papers.id = recovered_jobs.paper_id;

  return query
  with next_job as (
    select jobs.id
    from public.paper_processing_jobs as jobs
    where
      jobs.status = 'pending'
      and jobs.run_after <= claimed_at
      and jobs.attempts < jobs.max_attempts
    order by jobs.created_at, jobs.id
    for update skip locked
    limit 1
  ),
  claimed_job as (
    update public.paper_processing_jobs as jobs
    set
      status = 'processing',
      attempts = jobs.attempts + 1,
      locked_at = claimed_at,
      claim_token = gen_random_uuid(),
      completed_at = null,
      updated_at = claimed_at
    from next_job
    where jobs.id = next_job.id
    returning jobs.*
  )
  select
    claimed_job.id,
    claimed_job.paper_id,
    claimed_job.arxiv_id,
    claimed_job.attempts,
    claimed_job.max_attempts,
    claimed_job.locked_at,
    claimed_job.claim_token
  from claimed_job;
end;
$$;
