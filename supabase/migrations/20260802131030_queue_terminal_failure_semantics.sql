alter table public.paper_processing_jobs
  add column if not exists claim_token uuid;

-- Claiming and stale-lock recovery must happen in one short transaction. The
-- function runs with the caller's permissions; only the server-side
-- service_role may execute it.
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
  update public.papers as papers
  set
    processing_status = 'failed',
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

revoke execute on function public.claim_next_paper_processing_job(timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_next_paper_processing_job(timestamptz)
  to service_role;
