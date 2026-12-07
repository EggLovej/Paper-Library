begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(10);

insert into public.papers (id, arxiv_id, url, processing_status)
values
  ('10000000-0000-0000-0000-000000000001', '2608.00001', 'https://arxiv.org/pdf/2608.00001', 'processing'),
  ('10000000-0000-0000-0000-000000000002', '2608.00002', 'https://arxiv.org/pdf/2608.00002', 'processing'),
  ('10000000-0000-0000-0000-000000000003', '2608.00003', 'https://arxiv.org/pdf/2608.00003', 'failed');

insert into public.paper_processing_jobs (
  id, paper_id, arxiv_id, status, attempts, max_attempts, run_after, locked_at
)
values
  (
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    '2608.00001', 'processing', 1, 4, now() - interval '1 hour', now() - interval '1 hour'
  ),
  (
    '20000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000002',
    '2608.00002', 'processing', 4, 4, now() - interval '1 hour', now() - interval '1 hour'
  ),
  (
    '20000000-0000-0000-0000-000000000003',
    '10000000-0000-0000-0000-000000000003',
    '2608.00003', 'failed', 4, 4, now() - interval '1 day', null
  );

create temporary table claimed_stale_job as
select * from public.claim_next_paper_processing_job(now() - interval '15 minutes');

select is((select job_id from claimed_stale_job), '20000000-0000-0000-0000-000000000001'::uuid, 'reclaims the non-exhausted stale job');
select is((select attempts from claimed_stale_job), 2, 'stale recovery consumes the next attempt when reclaimed');
select ok((select claim_token is not null from claimed_stale_job), 'claim receives a fencing token');
select is((select status from public.paper_processing_jobs where id = '20000000-0000-0000-0000-000000000002'), 'failed', 'stale final attempt is terminal');
select is((select processing_status from public.papers where id = '10000000-0000-0000-0000-000000000002'), 'failed', 'stale terminal job fails its paper');

update public.paper_processing_jobs
set status = 'completed', locked_at = null, claim_token = null, completed_at = now()
where id = '20000000-0000-0000-0000-000000000001';

insert into public.paper_processing_jobs (
  id, paper_id, arxiv_id, status, attempts, max_attempts, run_after
)
values (
  '20000000-0000-0000-0000-000000000004',
  '10000000-0000-0000-0000-000000000003',
  '2608.00003', 'pending', 0, 4, now() - interval '1 minute'
);

create temporary table claimed_manual_retry as
select * from public.claim_next_paper_processing_job(now() - interval '15 minutes');

select is((select job_id from claimed_manual_retry), '20000000-0000-0000-0000-000000000004'::uuid, 'manual retry claims a fresh job');
select is((select attempts from claimed_manual_retry), 1, 'manual retry starts from its first attempt');
select is((select status from public.paper_processing_jobs where id = '20000000-0000-0000-0000-000000000003'), 'failed', 'manual retry preserves failed job history');
select is((select attempts from public.paper_processing_jobs where id = '20000000-0000-0000-0000-000000000003'), 4, 'manual retry does not reset historical attempts');
select ok((select claim_token is not null from claimed_manual_retry), 'manual retry claim is fenced');

select * from finish();
rollback;
