begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(16);

select is(public.paper_worker_has_due_work(), false, 'an empty queue needs no worker');
select is(public.kick_paper_worker(), null, 'nothing is sent for an empty queue');

insert into public.papers (id, arxiv_id, url, processing_status)
values ('30000000-0000-0000-0000-000000000001', '2612.00001', 'https://arxiv.org/pdf/2612.00001', 'pending');

insert into public.paper_processing_jobs (id, paper_id, arxiv_id, status, run_after)
values (
  '40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  '2612.00001', 'pending', now() + interval '1 hour'
);

select is(
  (select completed_steps from public.paper_processing_jobs where id = '40000000-0000-0000-0000-000000000001'),
  '{}'::text[],
  'a new job starts with no finished steps'
);
select is(public.paper_worker_has_due_work(), false, 'a job scheduled for later is not due');

update public.paper_processing_jobs
set run_after = now() - interval '1 minute'
where id = '40000000-0000-0000-0000-000000000001';
select is(public.paper_worker_has_due_work(), true, 'a waiting job whose time has come is due');

update public.paper_processing_jobs
set status = 'processing', locked_at = now() - interval '2 minutes'
where id = '40000000-0000-0000-0000-000000000001';
select is(public.paper_worker_has_due_work(), false, 'a job that is being worked on is left alone');

update public.paper_processing_jobs
set locked_at = now() - interval '10 minutes'
where id = '40000000-0000-0000-0000-000000000001';
select is(public.paper_worker_has_due_work(), true, 'a job whose worker went silent ten minutes ago is due');

update public.paper_processing_jobs
set status = 'completed', locked_at = null, completed_at = now()
where id = '40000000-0000-0000-0000-000000000001';
select is(public.paper_worker_has_due_work(), false, 'a finished job is not due');

update public.paper_processing_jobs
set status = 'pending', completed_at = null, run_after = now() - interval '1 minute'
where id = '40000000-0000-0000-0000-000000000001';
select is(public.kick_paper_worker(), null, 'without the Vault entries nothing is sent');
select is((select count(*) from net.http_request_queue), 0::bigint, 'and no request is queued');

select vault.create_secret('http://worker.invalid/api/jobs/process', 'paper_worker_url');
select vault.create_secret('test-worker-secret', 'paper_worker_secret');

select isnt(public.kick_paper_worker(), null, 'with due work and both Vault entries a request is queued');
select is(
  (select url from net.http_request_queue order by id desc limit 1),
  'http://worker.invalid/api/jobs/process',
  'the request goes to the address from Vault'
);
select is(
  (select headers ->> 'Authorization' from net.http_request_queue order by id desc limit 1),
  'Bearer test-worker-secret',
  'the request carries the secret from Vault as a bearer token'
);

select is(
  (select schedule from cron.job where jobname = 'paper-worker-heartbeat'),
  '* * * * *',
  'the heartbeat is scheduled every minute'
);
select ok(
  not has_function_privilege('anon', 'public.kick_paper_worker()', 'execute'),
  'visitors cannot trigger the worker through the API'
);
select ok(
  not has_function_privilege('authenticated', 'public.kick_paper_worker()', 'execute'),
  'signed-in API users cannot trigger the worker either'
);

select * from finish();
rollback;
