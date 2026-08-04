begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(23);

insert into public.papers (
  id,
  arxiv_id,
  url,
  processing_status
) values (
  '11000000-0000-0000-0000-000000000001',
  '2608.10001',
  'https://arxiv.org/pdf/2608.10001',
  'pending'
);

insert into public.paper_processing_jobs (
  id,
  paper_id,
  arxiv_id,
  status,
  attempts,
  max_attempts,
  run_after
) values (
  '21000000-0000-0000-0000-000000000001',
  '11000000-0000-0000-0000-000000000001',
  '2608.10001',
  'pending',
  0,
  4,
  now() - interval '1 minute'
);

create temporary table first_claim as
select * from public.claim_next_paper_processing_job(
  now() - interval '15 minutes'
);

select ok(
  (select claim_token is not null from first_claim),
  'the first worker receives a claim token'
);

select ok(
  (
    select lease_active
    from public.begin_paper_processing_attempt(
      '21000000-0000-0000-0000-000000000001',
      (select claim_token from first_claim)
    )
  ),
  'the first worker can begin while its claim is active'
);

insert into public.paper_generation_runs (
  id,
  job_id,
  claim_token,
  paper_id,
  arxiv_id,
  model,
  prompt_version,
  prompt_text,
  output,
  status,
  acceptance_status
) values (
  '31000000-0000-0000-0000-000000000001',
  '21000000-0000-0000-0000-000000000001',
  (select claim_token from first_claim),
  '11000000-0000-0000-0000-000000000001',
  '2608.10001',
  'test-model',
  'test-v1',
  'test prompt',
  '{"title":"stale output"}'::jsonb,
  'completed',
  'pending'
);

update public.paper_processing_jobs
set locked_at = now() - interval '1 hour'
where id = '21000000-0000-0000-0000-000000000001';

create temporary table second_claim as
select * from public.claim_next_paper_processing_job(
  now() - interval '15 minutes'
);

select isnt(
  (select claim_token from second_claim),
  (select claim_token from first_claim),
  'lease expiry gives the second worker a different fencing token'
);

select is(
  public.accept_paper_generation_run(
    p_job_id => '21000000-0000-0000-0000-000000000001',
    p_claim_token => (select claim_token from first_claim),
    p_generation_run_id => '31000000-0000-0000-0000-000000000001',
    p_authors => array['Stale Author'],
    p_summary_overview => 'Stale overview',
    p_summary_overview_easy => 'Stale easy overview',
    p_summary_overview_caveman => 'Stale caveman overview',
    p_summary_contributions => 'Stale contributions',
    p_summary_contributions_easy => 'Stale easy contributions',
    p_summary_contributions_caveman => 'Stale caveman contributions',
    p_summary_prior_work_delta => 'Stale delta',
    p_summary_prior_work_delta_easy => 'Stale easy delta',
    p_summary_prior_work_delta_caveman => 'Stale caveman delta',
    p_summary_project_ideas => array['Stale idea'],
    p_processing_model => 'stale-model',
    p_title => 'Stale title',
    p_abstract => 'Stale abstract'
  ),
  false,
  'a stale worker cannot accept its generation'
);

select is(
  (
    select acceptance_status
    from public.paper_generation_runs
    where id = '31000000-0000-0000-0000-000000000001'
  ),
  'discarded',
  'the stale generation remains recorded as discarded'
);

select is(
  (
    select title
    from public.papers
    where id = '11000000-0000-0000-0000-000000000001'
  ),
  null::text,
  'stale output never reaches the paper'
);

insert into public.paper_generation_runs (
  id,
  job_id,
  claim_token,
  paper_id,
  arxiv_id,
  model,
  prompt_version,
  prompt_text,
  output,
  status,
  acceptance_status
) values (
  '31000000-0000-0000-0000-000000000002',
  '21000000-0000-0000-0000-000000000001',
  (select claim_token from second_claim),
  '11000000-0000-0000-0000-000000000001',
  '2608.10001',
  'test-model',
  'test-v1',
  'test prompt',
  '{"title":"current output","authors":["Current Author"],"abstract":"Current abstract","overview":"Current overview","overview_easy":"Current easy overview","overview_caveman":"Current caveman overview","main_contributions":"Current contributions","main_contributions_easy":"Current easy contributions","main_contributions_caveman":"Current caveman contributions","prior_work_delta":"Current delta","prior_work_delta_easy":"Current easy delta","prior_work_delta_caveman":"Current caveman delta","project_ideas":["Current idea"]}'::jsonb,
  'completed',
  'pending'
);

select is(
  public.accept_paper_generation_run(
    p_job_id => '21000000-0000-0000-0000-000000000001',
    p_claim_token => (select claim_token from second_claim),
    p_generation_run_id => '31000000-0000-0000-0000-000000000002',
    p_authors => array['Current Author'],
    p_summary_overview => 'Current overview',
    p_summary_overview_easy => 'Current easy overview',
    p_summary_overview_caveman => 'Current caveman overview',
    p_summary_contributions => 'Current contributions',
    p_summary_contributions_easy => 'Current easy contributions',
    p_summary_contributions_caveman => 'Current caveman contributions',
    p_summary_prior_work_delta => 'Current delta',
    p_summary_prior_work_delta_easy => 'Current easy delta',
    p_summary_prior_work_delta_caveman => 'Current caveman delta',
    p_summary_project_ideas => array['Current idea'],
    p_processing_model => 'current-model',
    p_title => 'Current title',
    p_abstract => 'Current abstract'
  ),
  true,
  'the current worker can accept its generation'
);

select is(
  (
    select title
    from public.papers
    where id = '11000000-0000-0000-0000-000000000001'
  ),
  'Current title',
  'the accepted generation becomes the paper output'
);

select is(
  (
    select acceptance_status
    from public.paper_generation_runs
    where id = '31000000-0000-0000-0000-000000000002'
  ),
  'accepted',
  'the current generation is explicitly marked accepted'
);

create temporary table first_delivery_attempt as
select * from public.prepare_paper_report_delivery(
  '21000000-0000-0000-0000-000000000001',
  (select claim_token from second_claim),
  '31000000-0000-0000-0000-000000000002'
);

select is(
  (select action from first_delivery_attempt),
  'send',
  'the active worker reserves the only delivery attempt'
);

select is(
  (select idempotency_key from first_delivery_attempt),
  'paper-report/21000000-0000-0000-0000-000000000001',
  'the provider idempotency key is stable for the job'
);

-- Simulate a process dying after paper persistence and after initiating the
-- external request, but before delivery/job finalization.
update public.paper_processing_jobs
set locked_at = now() - interval '1 hour'
where id = '21000000-0000-0000-0000-000000000001';

create temporary table third_claim as
select * from public.claim_next_paper_processing_job(
  now() - interval '15 minutes'
);

select is(
  public.finalize_paper_report_delivery(
    '21000000-0000-0000-0000-000000000001',
    (select claim_token from second_claim),
    'sent',
    'email-from-stale-worker',
    null
  ),
  false,
  'the worker that lost its lease cannot finalize delivery state'
);

select is(
  (
    select accepted_generation_run_id
    from public.begin_paper_processing_attempt(
      '21000000-0000-0000-0000-000000000001',
      (select claim_token from third_claim)
    )
  ),
  '31000000-0000-0000-0000-000000000002'::uuid,
  'the replacement worker resumes the accepted generation'
);

create temporary table resumed_delivery_attempt as
select * from public.prepare_paper_report_delivery(
  '21000000-0000-0000-0000-000000000001',
  (select claim_token from third_claim),
  '31000000-0000-0000-0000-000000000002'
);

select is(
  (select action from resumed_delivery_attempt),
  'reconciliation_required',
  'an ambiguous external request is not sent a second time'
);

select is(
  (select idempotency_key from resumed_delivery_attempt),
  (select idempotency_key from first_delivery_attempt),
  'the replacement worker observes the same provider key'
);

select is(
  (
    select count(*)::integer
    from public.paper_report_deliveries
    where job_id = '21000000-0000-0000-0000-000000000001'
  ),
  1,
  'only one durable delivery attempt exists for the job'
);

select is(
  public.finalize_paper_report_delivery(
    '21000000-0000-0000-0000-000000000001',
    (select claim_token from third_claim),
    'unknown',
    null,
    'Provider outcome requires reconciliation.'
  ),
  true,
  'the replacement worker records the ambiguous delivery without resending'
);

select is(
  (
    select status
    from public.paper_report_deliveries
    where job_id = '21000000-0000-0000-0000-000000000001'
  ),
  'unknown',
  'the ambiguous delivery remains visible for operations'
);

select is(
  public.complete_paper_processing_attempt(
    '21000000-0000-0000-0000-000000000001',
    (select claim_token from third_claim)
  ),
  true,
  'the replacement worker can finalize the already-persisted paper'
);

select is(
  (
    select status
    from public.paper_processing_jobs
    where id = '21000000-0000-0000-0000-000000000001'
  ),
  'completed',
  'the resumed job reaches completed without another email attempt'
);

select is(
  public.reconcile_paper_report_delivery(
    '21000000-0000-0000-0000-000000000001',
    'sent',
    'reconciled-email-id',
    null
  ),
  true,
  'a provider-confirmed delivery can be reconciled after job completion'
);

select is(
  (
    select status
    from public.paper_report_deliveries
    where job_id = '21000000-0000-0000-0000-000000000001'
  ),
  'sent',
  'reconciliation finalizes the durable delivery record'
);

select ok(
  (
    select report_email_sent_at is not null
    from public.papers
    where id = '11000000-0000-0000-0000-000000000001'
  ),
  'reconciliation updates the paper email marker'
);

select * from finish();
rollback;
