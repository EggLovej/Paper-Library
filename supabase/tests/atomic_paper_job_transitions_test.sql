begin;

create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set local search_path = public, extensions;

select plan(29);

create temporary table first_submission as
select *
from public.submit_paper_and_enqueue(
  '2608.20001',
  'https://arxiv.org/pdf/2608.20001',
  null,
  null,
  null
);

select is(
  (select created from first_submission),
  true,
  'a first submission creates the paper'
);
select is(
  (select queued from first_submission),
  true,
  'a first submission creates its processing job'
);
select is(
  (
    select count(*)::integer
    from public.papers
    where arxiv_id = '2608.20001'
  ),
  1,
  'the transaction creates exactly one paper'
);
select is(
  (
    select count(*)::integer
    from public.paper_processing_jobs
    where paper_id = (select paper_id from first_submission)
      and status in ('pending', 'processing')
  ),
  1,
  'a new pending paper always has one active job'
);

create temporary table repeated_submission as
select *
from public.submit_paper_and_enqueue(
  '2608.20001',
  'https://arxiv.org/pdf/2608.20001',
  null,
  null,
  null
);

select is(
  (select created from repeated_submission),
  false,
  'a repeated submission is recognized after an ambiguous timeout'
);
select is(
  (select job_id from repeated_submission),
  (select job_id from first_submission),
  'a repeated submission returns the committed job'
);
select is(
  (
    select count(*)::integer
    from public.paper_processing_jobs
    where paper_id = (select paper_id from first_submission)
      and status in ('pending', 'processing')
  ),
  1,
  'a repeated submission cannot create a duplicate active job'
);

select extensions.dblink_connect(
  'submission_one',
  format(
    'host=%s dbname=%I port=%s user=postgres password=postgres',
    inet_server_addr(),
    current_database(),
    inet_server_port()
  )
);
select extensions.dblink_connect(
  'submission_two',
  format(
    'host=%s dbname=%I port=%s user=postgres password=postgres',
    inet_server_addr(),
    current_database(),
    inet_server_port()
  )
);
select extensions.dblink_send_query(
  'submission_one',
  $query$
    select * from public.submit_paper_and_enqueue(
      '2608.20002',
      'https://arxiv.org/pdf/2608.20002',
      null,
      null,
      null
    )
  $query$
);
select extensions.dblink_send_query(
  'submission_two',
  $query$
    select * from public.submit_paper_and_enqueue(
      '2608.20002',
      'https://arxiv.org/pdf/2608.20002',
      null,
      null,
      null
    )
  $query$
);

create temporary table concurrent_submission_one as
select *
from extensions.dblink_get_result('submission_one') as result (
  paper_id uuid,
  arxiv_id text,
  processing_status text,
  job_id uuid,
  job_status text,
  created boolean,
  queued boolean
);
create temporary table concurrent_submission_two as
select *
from extensions.dblink_get_result('submission_two') as result (
  paper_id uuid,
  arxiv_id text,
  processing_status text,
  job_id uuid,
  job_status text,
  created boolean,
  queued boolean
);
select extensions.dblink_disconnect('submission_one');
select extensions.dblink_disconnect('submission_two');

select is(
  (select paper_id from concurrent_submission_one),
  (select paper_id from concurrent_submission_two),
  'concurrent submissions resolve to the same paper'
);
select is(
  (select job_id from concurrent_submission_one),
  (select job_id from concurrent_submission_two),
  'concurrent submissions resolve to the same active job'
);
select is(
  (
    select count(*)::integer
    from public.papers
    where arxiv_id = '2608.20002'
  ),
  1,
  'concurrent submissions commit one paper'
);
select is(
  (
    select count(*)::integer
    from public.paper_processing_jobs as jobs
    join public.papers as papers on papers.id = jobs.paper_id
    where papers.arxiv_id = '2608.20002'
      and jobs.status in ('pending', 'processing')
  ),
  1,
  'concurrent submissions commit one active job'
);

-- dblink requests commit outside this test transaction. Clean their fixture in
-- a separate committed session so this file cannot affect later pgTAP files.
select extensions.dblink_connect(
  'submission_cleanup',
  format(
    'host=%s dbname=%I port=%s user=postgres password=postgres',
    inet_server_addr(),
    current_database(),
    inet_server_port()
  )
);
select extensions.dblink_exec(
  'submission_cleanup',
  $query$
    delete from public.papers where arxiv_id = '2608.20002'
  $query$
);
select extensions.dblink_disconnect('submission_cleanup');

-- Run fault injection after the cross-connection checks: creating a trigger
-- holds a relation lock until this test transaction rolls back.
create function public.reject_test_job_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'injected job insert failure' using errcode = 'PT001';
end;
$$;

create trigger reject_test_job_insert
before insert on public.paper_processing_jobs
for each row execute function public.reject_test_job_insert();

do $$
begin
  perform *
  from public.submit_paper_and_enqueue(
    '2608.20000',
    'https://arxiv.org/pdf/2608.20000',
    null,
    null,
    null
  );
  raise exception 'the injected job failure was not raised' using errcode = 'PT002';
exception
  when sqlstate 'PT001' then null;
end;
$$;

drop trigger reject_test_job_insert on public.paper_processing_jobs;
drop function public.reject_test_job_insert();

select is(
  (
    select count(*)::integer
    from public.papers
    where arxiv_id = '2608.20000'
  ),
  0,
  'a job insert failure rolls back the paper insert'
);

insert into public.papers (
  id,
  arxiv_id,
  url,
  processing_status,
  processing_error,
  processing_model
) values (
  '12000000-0000-0000-0000-000000000001',
  '2608.20003',
  'https://arxiv.org/pdf/2608.20003',
  'failed',
  'old failure',
  'old-model'
);
insert into public.paper_processing_jobs (
  id,
  paper_id,
  arxiv_id,
  status,
  attempts,
  max_attempts,
  completed_at
) values (
  '22000000-0000-0000-0000-000000000001',
  '12000000-0000-0000-0000-000000000001',
  '2608.20003',
  'failed',
  4,
  4,
  now()
);

create temporary table retry_result as
select *
from public.queue_paper_processing(
  '12000000-0000-0000-0000-000000000001',
  'retry'
);

select is((select outcome from retry_result), 'queued', 'retry is queued');
select is(
  (
    select processing_status
    from public.papers
    where id = '12000000-0000-0000-0000-000000000001'
  ),
  'pending',
  'retry updates the paper state in the same transaction'
);
select is(
  (
    select attempts
    from public.paper_processing_jobs
    where id = (select job_id from retry_result)
  ),
  0,
  'retry creates a fresh attempt budget'
);

create temporary table repeated_retry_result as
select *
from public.queue_paper_processing(
  '12000000-0000-0000-0000-000000000001',
  'retry'
);

select is(
  (select job_id from repeated_retry_result),
  (select job_id from retry_result),
  'an ambiguous retry response returns the existing job'
);
select is(
  (
    select count(*)::integer
    from public.paper_processing_jobs
    where paper_id = '12000000-0000-0000-0000-000000000001'
      and status in ('pending', 'processing')
  ),
  1,
  'retry leaves exactly one active job'
);

insert into public.papers (
  id,
  arxiv_id,
  url,
  processing_status,
  processing_model,
  report_email_sent_at,
  report_email_error
) values (
  '12000000-0000-0000-0000-000000000002',
  '2608.20004',
  'https://arxiv.org/pdf/2608.20004',
  'completed',
  'old-model',
  now(),
  'old email error'
);

create temporary table reprocess_result as
select *
from public.queue_paper_processing(
  '12000000-0000-0000-0000-000000000002',
  'reprocess'
);

select is(
  (select outcome from reprocess_result),
  'queued',
  'reprocess is queued'
);
select is(
  (
    select processing_status
    from public.papers
    where id = '12000000-0000-0000-0000-000000000002'
  ),
  'pending',
  'reprocess and paper reset commit together'
);
select is(
  (
    select report_email_sent_at
    from public.papers
    where id = '12000000-0000-0000-0000-000000000002'
  ),
  null::timestamptz,
  'reprocess clears the previous report-delivery marker'
);

create temporary table repeated_reprocess_result as
select *
from public.queue_paper_processing(
  '12000000-0000-0000-0000-000000000002',
  'reprocess'
);

select is(
  (select job_id from repeated_reprocess_result),
  (select job_id from reprocess_result),
  'an ambiguous reprocess response returns the existing job'
);
select is(
  (
    select count(*)::integer
    from public.paper_processing_jobs
    where paper_id = '12000000-0000-0000-0000-000000000002'
      and status in ('pending', 'processing')
  ),
  1,
  'reprocess leaves exactly one active job'
);

insert into public.papers (
  id,
  arxiv_id,
  url,
  processing_status
) values (
  '12000000-0000-0000-0000-000000000003',
  '2608.20005',
  'https://arxiv.org/pdf/2608.20005',
  'processing'
);
insert into public.paper_processing_jobs (
  id,
  paper_id,
  arxiv_id,
  status,
  attempts,
  max_attempts,
  locked_at,
  claim_token
) values (
  '22000000-0000-0000-0000-000000000003',
  '12000000-0000-0000-0000-000000000003',
  '2608.20005',
  'processing',
  1,
  4,
  now(),
  '42000000-0000-0000-0000-000000000003'
);

select is(
  public.fail_paper_processing_attempt(
    p_job_id => '22000000-0000-0000-0000-000000000003',
    p_claim_token => '42000000-0000-0000-0000-000000000003',
    p_terminal => false,
    p_error => 'retryable failure',
    p_next_run_after => now() + interval '2 minutes'
  ),
  true,
  'a retryable failure transition succeeds'
);
select is(
  (
    select status
    from public.paper_processing_jobs
    where id = '22000000-0000-0000-0000-000000000003'
  ),
  'pending',
  'a retryable failure returns the job to pending'
);
select is(
  (
    select processing_status
    from public.papers
    where id = '12000000-0000-0000-0000-000000000003'
  ),
  'pending',
  'a retryable failure returns the paper to pending atomically'
);
select is(
  (
    select processing_error
    from public.papers
    where id = '12000000-0000-0000-0000-000000000003'
  ),
  (
    select last_error
    from public.paper_processing_jobs
    where id = '22000000-0000-0000-0000-000000000003'
  ),
  'paper and job retain the same retryable failure reason'
);

insert into public.papers (
  id,
  arxiv_id,
  url,
  processing_status
) values (
  '12000000-0000-0000-0000-000000000004',
  '2608.20006',
  'https://arxiv.org/pdf/2608.20006',
  'processing'
);
insert into public.paper_processing_jobs (
  id,
  paper_id,
  arxiv_id,
  status,
  attempts,
  max_attempts,
  locked_at,
  claim_token
) values (
  '22000000-0000-0000-0000-000000000004',
  '12000000-0000-0000-0000-000000000004',
  '2608.20006',
  'processing',
  4,
  4,
  now(),
  '42000000-0000-0000-0000-000000000004'
);

select is(
  public.fail_paper_processing_attempt(
    p_job_id => '22000000-0000-0000-0000-000000000004',
    p_claim_token => '42000000-0000-0000-0000-000000000004',
    p_terminal => true,
    p_error => 'terminal failure'
  ),
  true,
  'a terminal failure transition succeeds'
);
select is(
  (
    select status
    from public.paper_processing_jobs
    where id = '22000000-0000-0000-0000-000000000004'
  ),
  'failed',
  'a terminal failure marks the job failed'
);
select is(
  (
    select processing_status
    from public.papers
    where id = '12000000-0000-0000-0000-000000000004'
  ),
  'failed',
  'a terminal failure marks the paper failed atomically'
);

select * from finish();
rollback;
