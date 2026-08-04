-- Fence every paper mutation to the worker's active claim. Generated output is
-- durable before it becomes authoritative, so work completed by a stale worker
-- remains observable without being mistaken for the accepted result.

alter table public.paper_generation_runs
  add column if not exists job_id uuid
    references public.paper_processing_jobs(id) on delete set null,
  add column if not exists claim_token uuid,
  add column if not exists acceptance_status text;

update public.paper_generation_runs
set acceptance_status = case
  when status = 'completed' then 'accepted'
  else 'discarded'
end
where acceptance_status is null;

alter table public.paper_generation_runs
  alter column acceptance_status set default 'pending',
  alter column acceptance_status set not null;

alter table public.paper_generation_runs
  drop constraint if exists paper_generation_runs_acceptance_status_check;

alter table public.paper_generation_runs
  add constraint paper_generation_runs_acceptance_status_check
  check (acceptance_status in ('pending', 'accepted', 'discarded'));

create unique index if not exists paper_generation_runs_one_accepted_per_job
on public.paper_generation_runs (job_id)
where acceptance_status = 'accepted' and job_id is not null;

create index if not exists paper_generation_runs_job_created_idx
on public.paper_generation_runs (job_id, created_at desc);

create table if not exists public.paper_report_deliveries (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique
    references public.paper_processing_jobs(id) on delete cascade,
  paper_id uuid not null
    references public.papers(id) on delete cascade,
  generation_run_id uuid not null
    references public.paper_generation_runs(id) on delete restrict,
  claim_token uuid not null,
  idempotency_key text not null unique,
  status text not null
    constraint paper_report_deliveries_status_check
    check (status in ('sending', 'sent', 'skipped', 'failed', 'unknown')),
  provider_email_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finalized_at timestamptz
);

create index if not exists paper_report_deliveries_paper_created_idx
on public.paper_report_deliveries (paper_id, created_at desc);

alter table public.paper_report_deliveries enable row level security;
revoke all privileges on table public.paper_report_deliveries
  from anon, authenticated;
grant select, insert, update, delete on table public.paper_report_deliveries
  to service_role;

create policy "Deny direct client access"
on public.paper_report_deliveries
for all to anon, authenticated
using (false)
with check (false);

create or replace function public.begin_paper_processing_attempt(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (
  lease_active boolean,
  accepted_generation_run_id uuid,
  accepted_output jsonb,
  accepted_model text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed_job public.paper_processing_jobs%rowtype;
  accepted_run_id uuid;
  accepted_run_output jsonb;
  accepted_run_model text;
begin
  select jobs.*
  into claimed_job
  from public.paper_processing_jobs as jobs
  where jobs.id = p_job_id
  for update;

  if claimed_job.id is null
     or claimed_job.status <> 'processing'
     or claimed_job.claim_token is distinct from p_claim_token then
    return query select false, null::uuid, null::jsonb, null::text;
    return;
  end if;

  select runs.id, runs.output, runs.model
  into accepted_run_id, accepted_run_output, accepted_run_model
  from public.paper_generation_runs as runs
  where runs.job_id = p_job_id
    and runs.acceptance_status = 'accepted'
  limit 1;

  update public.papers
  set
    processing_status = case
      when accepted_run_id is null then 'processing'
      else 'completed'
    end,
    processing_error = null,
    updated_at = clock_timestamp()
  where id = claimed_job.paper_id;

  return query select
    true,
    accepted_run_id,
    accepted_run_output,
    accepted_run_model;
end;
$$;

create or replace function public.accept_paper_generation_run(
  p_job_id uuid,
  p_claim_token uuid,
  p_generation_run_id uuid,
  p_authors text[],
  p_summary_overview text,
  p_summary_overview_easy text,
  p_summary_overview_caveman text,
  p_summary_contributions text,
  p_summary_contributions_easy text,
  p_summary_contributions_caveman text,
  p_summary_prior_work_delta text,
  p_summary_prior_work_delta_easy text,
  p_summary_prior_work_delta_caveman text,
  p_summary_project_ideas text[],
  p_processing_model text,
  p_title text default null,
  p_abstract text default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed_job public.paper_processing_jobs%rowtype;
  candidate_run public.paper_generation_runs%rowtype;
  existing_accepted_run_id uuid;
begin
  select jobs.*
  into claimed_job
  from public.paper_processing_jobs as jobs
  where jobs.id = p_job_id
  for update;

  if claimed_job.id is null
     or claimed_job.status <> 'processing'
     or claimed_job.claim_token is distinct from p_claim_token then
    update public.paper_generation_runs
    set acceptance_status = 'discarded'
    where id = p_generation_run_id
      and job_id = p_job_id
      and claim_token = p_claim_token
      and acceptance_status = 'pending';
    return false;
  end if;

  select runs.*
  into candidate_run
  from public.paper_generation_runs as runs
  where runs.id = p_generation_run_id
    and runs.job_id = p_job_id
    and runs.paper_id = claimed_job.paper_id
    and runs.claim_token = p_claim_token
  for update;

  if candidate_run.id is null or candidate_run.status <> 'completed' then
    return false;
  end if;

  select runs.id
  into existing_accepted_run_id
  from public.paper_generation_runs as runs
  where runs.job_id = p_job_id
    and runs.acceptance_status = 'accepted'
  limit 1;

  if existing_accepted_run_id is not null then
    if existing_accepted_run_id <> p_generation_run_id then
      update public.paper_generation_runs
      set acceptance_status = 'discarded'
      where id = p_generation_run_id and acceptance_status = 'pending';
      return false;
    end if;

    return true;
  end if;

  update public.papers
  set
    title = p_title,
    authors = p_authors,
    abstract = p_abstract,
    summary_overview = p_summary_overview,
    summary_overview_easy = p_summary_overview_easy,
    summary_overview_caveman = p_summary_overview_caveman,
    summary_contributions = p_summary_contributions,
    summary_contributions_easy = p_summary_contributions_easy,
    summary_contributions_caveman = p_summary_contributions_caveman,
    summary_prior_work_delta = p_summary_prior_work_delta,
    summary_prior_work_delta_easy = p_summary_prior_work_delta_easy,
    summary_prior_work_delta_caveman = p_summary_prior_work_delta_caveman,
    summary_project_ideas = p_summary_project_ideas,
    processing_status = 'completed',
    processing_error = null,
    processing_model = p_processing_model,
    updated_at = clock_timestamp()
  where id = claimed_job.paper_id;

  update public.paper_generation_runs
  set acceptance_status = 'accepted'
  where id = p_generation_run_id;

  update public.paper_generation_runs
  set acceptance_status = 'discarded'
  where job_id = p_job_id
    and id <> p_generation_run_id
    and acceptance_status = 'pending';

  return true;
end;
$$;

create or replace function public.prepare_paper_report_delivery(
  p_job_id uuid,
  p_claim_token uuid,
  p_generation_run_id uuid
)
returns table (
  action text,
  idempotency_key text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed_job public.paper_processing_jobs%rowtype;
  delivery public.paper_report_deliveries%rowtype;
  generated_key text := 'paper-report/' || p_job_id::text;
begin
  select jobs.*
  into claimed_job
  from public.paper_processing_jobs as jobs
  where jobs.id = p_job_id
  for update;

  if claimed_job.id is null
     or claimed_job.status <> 'processing'
     or claimed_job.claim_token is distinct from p_claim_token then
    return query select 'lease_lost'::text, null::text;
    return;
  end if;

  if not exists (
    select 1
    from public.paper_generation_runs as runs
    where runs.id = p_generation_run_id
      and runs.job_id = p_job_id
      and runs.paper_id = claimed_job.paper_id
      and runs.acceptance_status = 'accepted'
  ) then
    return query select 'generation_not_accepted'::text, null::text;
    return;
  end if;

  select deliveries.*
  into delivery
  from public.paper_report_deliveries as deliveries
  where deliveries.job_id = p_job_id
  for update;

  if delivery.id is null then
    insert into public.paper_report_deliveries (
      job_id,
      paper_id,
      generation_run_id,
      claim_token,
      idempotency_key,
      status
    ) values (
      p_job_id,
      claimed_job.paper_id,
      p_generation_run_id,
      p_claim_token,
      generated_key,
      'sending'
    );

    return query select 'send'::text, generated_key;
    return;
  end if;

  return query
  select
    case delivery.status
      when 'sent' then 'already_sent'
      when 'skipped' then 'already_skipped'
      when 'failed' then 'already_failed'
      else 'reconciliation_required'
    end,
    delivery.idempotency_key;
end;
$$;

create or replace function public.finalize_paper_report_delivery(
  p_job_id uuid,
  p_claim_token uuid,
  p_status text,
  p_provider_email_id text default null,
  p_error text default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed_job public.paper_processing_jobs%rowtype;
  delivery_finalized_at timestamptz := clock_timestamp();
begin
  if p_status not in ('sent', 'skipped', 'failed', 'unknown') then
    raise exception 'Invalid delivery status.' using errcode = '22023';
  end if;

  select jobs.*
  into claimed_job
  from public.paper_processing_jobs as jobs
  where jobs.id = p_job_id
  for update;

  if claimed_job.id is null
     or claimed_job.status <> 'processing'
     or claimed_job.claim_token is distinct from p_claim_token then
    return false;
  end if;

  update public.paper_report_deliveries
  set
    claim_token = p_claim_token,
    status = p_status,
    provider_email_id = p_provider_email_id,
    error = p_error,
    finalized_at = delivery_finalized_at,
    updated_at = delivery_finalized_at
  where job_id = p_job_id
    and status = 'sending'
    and (
      claim_token = p_claim_token
      or p_status = 'unknown'
    );

  if not found then
    return false;
  end if;

  update public.papers
  set
    report_email_sent_at = case
      when p_status = 'sent' then delivery_finalized_at
      else report_email_sent_at
    end,
    report_email_error = case
      when p_status in ('sent', 'skipped') then null
      else p_error
    end,
    updated_at = delivery_finalized_at
  where id = claimed_job.paper_id;

  return true;
end;
$$;

create or replace function public.complete_paper_processing_attempt(
  p_job_id uuid,
  p_claim_token uuid
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  attempt_completed_at timestamptz := clock_timestamp();
begin
  update public.paper_processing_jobs as jobs
  set
    status = 'completed',
    completed_at = attempt_completed_at,
    locked_at = null,
    claim_token = null,
    last_error = null,
    updated_at = attempt_completed_at
  from public.papers as papers
  where jobs.id = p_job_id
    and jobs.status = 'processing'
    and jobs.claim_token = p_claim_token
    and papers.id = jobs.paper_id
    and papers.processing_status = 'completed';

  return found;
end;
$$;

create or replace function public.fail_paper_processing_attempt(
  p_job_id uuid,
  p_claim_token uuid,
  p_terminal boolean,
  p_error text,
  p_next_run_after timestamptz default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  failed_at timestamptz := clock_timestamp();
  failed_paper_id uuid;
begin
  update public.paper_processing_jobs
  set
    status = case when p_terminal then 'failed' else 'pending' end,
    run_after = case
      when p_terminal then run_after
      else coalesce(p_next_run_after, failed_at)
    end,
    locked_at = null,
    claim_token = null,
    completed_at = case when p_terminal then failed_at else null end,
    last_error = p_error,
    updated_at = failed_at
  where id = p_job_id
    and status = 'processing'
    and claim_token = p_claim_token
  returning paper_id into failed_paper_id;

  if failed_paper_id is null then
    return false;
  end if;

  update public.papers
  set
    processing_status = case when p_terminal then 'failed' else 'pending' end,
    processing_error = p_error,
    updated_at = failed_at
  where id = failed_paper_id;

  update public.paper_generation_runs
  set acceptance_status = 'discarded'
  where job_id = p_job_id
    and acceptance_status = 'pending';

  return true;
end;
$$;

revoke execute on function public.begin_paper_processing_attempt(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.accept_paper_generation_run(
  uuid, uuid, uuid, text[], text, text, text, text, text, text, text, text,
  text, text[], text, text, text
) from public, anon, authenticated;
revoke execute on function public.prepare_paper_report_delivery(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.finalize_paper_report_delivery(
  uuid, uuid, text, text, text
) from public, anon, authenticated;
revoke execute on function public.complete_paper_processing_attempt(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.fail_paper_processing_attempt(
  uuid, uuid, boolean, text, timestamptz
) from public, anon, authenticated;

grant execute on function public.begin_paper_processing_attempt(uuid, uuid)
  to service_role;
grant execute on function public.accept_paper_generation_run(
  uuid, uuid, uuid, text[], text, text, text, text, text, text, text, text,
  text, text[], text, text, text
) to service_role;
grant execute on function public.prepare_paper_report_delivery(uuid, uuid, uuid)
  to service_role;
grant execute on function public.finalize_paper_report_delivery(
  uuid, uuid, text, text, text
) to service_role;
grant execute on function public.complete_paper_processing_attempt(uuid, uuid)
  to service_role;
grant execute on function public.fail_paper_processing_attempt(
  uuid, uuid, boolean, text, timestamptz
) to service_role;
