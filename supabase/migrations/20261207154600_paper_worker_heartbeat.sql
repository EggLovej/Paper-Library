-- Heartbeat for the paper worker.
--
-- Once a minute the database checks whether a job is waiting or a worker has
-- gone silent, and only then calls the application's worker endpoint. With an
-- empty queue nothing leaves the database.
--
-- The endpoint address and its bearer secret are read from Supabase Vault and
-- are never part of a migration. Until both exist the heartbeat does nothing:
--
--   select vault.create_secret('https://<host>/api/jobs/process', 'paper_worker_url');
--   select vault.create_secret('<the value of CRON_SECRET>', 'paper_worker_secret');

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- True when the worker has something to do: a job whose time has come, or a
-- job whose worker stopped reporting. The default age matches STALE_LOCK_MS in
-- lib/jobs/paper-processing-jobs.ts.
create or replace function public.paper_worker_has_due_work(
  p_stale_before timestamptz default (now() - interval '7 minutes')
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.paper_processing_jobs as jobs
    where
      (jobs.status = 'pending' and jobs.run_after <= now())
      or (jobs.status = 'processing' and jobs.locked_at < p_stale_before)
  );
$$;

-- Asks the application to run the worker. Returns the pg_net request id, or
-- null when there was nothing to do or the Vault entries are missing.
create or replace function public.kick_paper_worker()
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  worker_url text;
  worker_secret text;
begin
  if not public.paper_worker_has_due_work() then
    return null;
  end if;

  select secrets.decrypted_secret into worker_url
  from vault.decrypted_secrets as secrets
  where secrets.name = 'paper_worker_url';

  select secrets.decrypted_secret into worker_secret
  from vault.decrypted_secrets as secrets
  where secrets.name = 'paper_worker_secret';

  if worker_url is null or worker_secret is null then
    return null;
  end if;

  -- The endpoint answers at once and works in the background, so a short
  -- timeout is enough.
  return net.http_post(
    url := worker_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || worker_secret
    ),
    timeout_milliseconds := 10000
  );
end;
$$;

revoke execute on function public.paper_worker_has_due_work(timestamptz)
  from public, anon, authenticated;
revoke execute on function public.kick_paper_worker()
  from public, anon, authenticated;

select cron.schedule(
  'paper-worker-heartbeat',
  '* * * * *',
  $$select public.kick_paper_worker()$$
);

-- pg_cron keeps one row per run. A week is enough to see what happened.
select cron.schedule(
  'paper-worker-heartbeat-cleanup',
  '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);
