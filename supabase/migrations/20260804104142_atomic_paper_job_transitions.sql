-- Paper lifecycle changes that span papers and jobs live in the database so a
-- request cannot commit only half of the intended transition. Both functions
-- are retry-safe: after an ambiguous client timeout, the same active job is
-- returned instead of creating a duplicate.

create or replace function public.submit_paper_and_enqueue(
  p_arxiv_id text,
  p_url text,
  p_source text default null,
  p_source_paper_id text default null,
  p_source_message_id text default null
)
returns table (
  paper_id uuid,
  arxiv_id text,
  processing_status text,
  job_id uuid,
  job_status text,
  created boolean,
  queued boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  selected_paper public.papers%rowtype;
  active_job public.paper_processing_jobs%rowtype;
  was_created boolean := false;
  transition_at timestamptz := clock_timestamp();
begin
  insert into public.papers (
    arxiv_id,
    url,
    processing_status,
    processing_model,
    source,
    source_paper_id,
    source_message_id
  ) values (
    p_arxiv_id,
    p_url,
    'pending',
    null,
    p_source,
    p_source_paper_id,
    p_source_message_id
  )
  on conflict do nothing
  returning * into selected_paper;

  if selected_paper.id is not null then
    was_created := true;
  else
    select papers.*
    into selected_paper
    from public.papers as papers
    where papers.arxiv_id = p_arxiv_id
       or (
         p_source is not null
         and p_source_paper_id is not null
         and papers.source = p_source
         and papers.source_paper_id = p_source_paper_id
       )
    order by (papers.arxiv_id = p_arxiv_id) desc
    limit 1
    for update;
  end if;

  if selected_paper.id is null then
    raise exception 'A conflicting paper could not be resolved.'
      using errcode = '23505';
  end if;

  select jobs.*
  into active_job
  from public.paper_processing_jobs as jobs
  where jobs.paper_id = selected_paper.id
    and jobs.status in ('pending', 'processing')
  order by jobs.created_at desc, jobs.id desc
  limit 1
  for update;

  if active_job.id is null
     and selected_paper.processing_status in ('pending', 'failed') then
    update public.papers
    set
      processing_status = 'pending',
      processing_error = null,
      processing_model = null,
      updated_at = transition_at
    where id = selected_paper.id
    returning * into selected_paper;

    insert into public.paper_processing_jobs (
      paper_id,
      arxiv_id,
      status,
      attempts,
      run_after,
      updated_at
    ) values (
      selected_paper.id,
      selected_paper.arxiv_id,
      'pending',
      0,
      transition_at,
      transition_at
    )
    returning * into active_job;
  end if;

  return query select
    selected_paper.id,
    selected_paper.arxiv_id,
    selected_paper.processing_status,
    active_job.id,
    active_job.status,
    was_created,
    active_job.id is not null;
end;
$$;

create or replace function public.queue_paper_processing(
  p_paper_id uuid,
  p_mode text
)
returns table (
  outcome text,
  error_message text,
  job_id uuid,
  job_status text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  selected_paper public.papers%rowtype;
  active_job public.paper_processing_jobs%rowtype;
  transition_at timestamptz := clock_timestamp();
begin
  if p_mode not in ('retry', 'reprocess') then
    raise exception 'Invalid queue mode.' using errcode = '22023';
  end if;

  select papers.*
  into selected_paper
  from public.papers as papers
  where papers.id = p_paper_id
  for update;

  if selected_paper.id is null then
    return query select
      'not_found'::text,
      'Paper not found.'::text,
      null::uuid,
      null::text;
    return;
  end if;

  select jobs.*
  into active_job
  from public.paper_processing_jobs as jobs
  where jobs.paper_id = selected_paper.id
    and jobs.status in ('pending', 'processing')
  order by jobs.created_at desc, jobs.id desc
  limit 1
  for update;

  if active_job.id is not null then
    return query select
      'queued'::text,
      null::text,
      active_job.id,
      active_job.status;
    return;
  end if;

  if p_mode = 'retry' and selected_paper.processing_status <> 'failed' then
    return query select
      'invalid_state'::text,
      'Only failed papers can be retried.'::text,
      null::uuid,
      null::text;
    return;
  end if;

  if p_mode = 'reprocess'
     and selected_paper.processing_status in ('pending', 'processing') then
    return query select
      'invalid_state'::text,
      'This paper is already queued or processing.'::text,
      null::uuid,
      null::text;
    return;
  end if;

  insert into public.paper_processing_jobs (
    paper_id,
    arxiv_id,
    status,
    attempts,
    run_after,
    updated_at
  ) values (
    selected_paper.id,
    selected_paper.arxiv_id,
    'pending',
    0,
    transition_at,
    transition_at
  )
  returning * into active_job;

  update public.papers
  set
    processing_status = 'pending',
    processing_error = null,
    processing_model = null,
    report_email_sent_at = case
      when p_mode = 'reprocess' then null
      else report_email_sent_at
    end,
    report_email_error = case
      when p_mode = 'reprocess' then null
      else report_email_error
    end,
    updated_at = transition_at
  where id = selected_paper.id;

  return query select
    'queued'::text,
    null::text,
    active_job.id,
    active_job.status;
end;
$$;

-- External email delivery cannot participate in the database transaction. An
-- operator calls this only after checking the provider by the stored
-- idempotency key. Unknown delivery is never retried automatically.
create or replace function public.reconcile_paper_report_delivery(
  p_job_id uuid,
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
  reconciled_paper_id uuid;
  reconciled_at timestamptz := clock_timestamp();
begin
  if p_status not in ('sent', 'failed') then
    raise exception 'Reconciled delivery status must be sent or failed.'
      using errcode = '22023';
  end if;

  update public.paper_report_deliveries
  set
    status = p_status,
    provider_email_id = p_provider_email_id,
    error = p_error,
    finalized_at = reconciled_at,
    updated_at = reconciled_at
  where job_id = p_job_id
    and status in ('sending', 'unknown')
  returning paper_id into reconciled_paper_id;

  if reconciled_paper_id is null then
    return false;
  end if;

  update public.papers
  set
    report_email_sent_at = case
      when p_status = 'sent' then reconciled_at
      else report_email_sent_at
    end,
    report_email_error = case
      when p_status = 'sent' then null
      else p_error
    end,
    updated_at = reconciled_at
  where id = reconciled_paper_id;

  return true;
end;
$$;

revoke execute on function public.submit_paper_and_enqueue(
  text, text, text, text, text
) from public, anon, authenticated;
revoke execute on function public.queue_paper_processing(uuid, text)
  from public, anon, authenticated;
revoke execute on function public.reconcile_paper_report_delivery(
  uuid, text, text, text
) from public, anon, authenticated;

grant execute on function public.submit_paper_and_enqueue(
  text, text, text, text, text
) to service_role;
grant execute on function public.queue_paper_processing(uuid, text)
  to service_role;
grant execute on function public.reconcile_paper_report_delivery(
  uuid, text, text, text
) to service_role;
