-- Verdicts go back to Scholar Inbox as ratings: Save is a thumbs-up (1), Skip
-- a thumbs-down (-1), and a verdict that is taken back removes the rating (0).
--
-- One row per paper says which rating Scholar Inbox should have and which one
-- it was last given. The database notes the wanted rating in the same
-- statement that changes the verdict, so the two cannot drift apart. The
-- worker sends what is due (lib/scholar-inbox/sync.ts).

create table if not exists public.scholar_inbox_sync (
  paper_id uuid primary key references public.papers (id) on delete cascade,
  wanted_rating smallint not null,
  wanted_at timestamptz not null default now(),
  status text not null default 'waiting',
  send_after timestamptz,
  sent_rating smallint,
  sent_at timestamptz,
  scholar_paper_id text,
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  constraint scholar_inbox_sync_wanted_rating_check
    check (wanted_rating in (-1, 0, 1)),
  constraint scholar_inbox_sync_sent_rating_check
    check (sent_rating is null or sent_rating in (-1, 0, 1)),
  constraint scholar_inbox_sync_status_check
    check (
      status in ('waiting', 'synced', 'logged', 'off', 'not_found', 'failed')
    ),
  -- A row has a time to be sent exactly while it waits.
  constraint scholar_inbox_sync_waiting_check
    check ((status = 'waiting') = (send_after is not null))
);

comment on table public.scholar_inbox_sync is
  'Which rating Scholar Inbox should have for a paper, and which one it was last given. Private.';
comment on column public.scholar_inbox_sync.wanted_rating is
  '1 for a saved paper, -1 for a skipped one, 0 when the verdict was taken back.';
comment on column public.scholar_inbox_sync.wanted_at is
  'When that decision was made. The worker uses it to notice a newer decision.';
comment on column public.scholar_inbox_sync.status is
  'waiting: queued for send_after. synced: Scholar Inbox has the wanted rating, or there is nothing to send. logged: a dry run recorded what would be sent. off: it came due while sync was off. not_found: Scholar Inbox does not know the paper. failed: Scholar Inbox refused the rating.';
comment on column public.scholar_inbox_sync.send_after is
  'When the rating may be sent. Ten minutes after the decision, so an undo usually comes first; later after a failed try.';
comment on column public.scholar_inbox_sync.sent_rating is
  'The rating Scholar Inbox was last given by this app. Empty when none was sent.';
comment on column public.scholar_inbox_sync.scholar_paper_id is
  'The paper''s number at Scholar Inbox, once it has been looked up.';
comment on column public.scholar_inbox_sync.attempts is
  'Failed tries for the rating that is waiting now.';
comment on column public.scholar_inbox_sync.first_attempt_at is
  'The first try for the rating that is waiting now. Lookups give up a week after it.';

create index if not exists scholar_inbox_sync_due_idx
  on public.scholar_inbox_sync (send_after)
  where status = 'waiting';

alter table public.scholar_inbox_sync enable row level security;

revoke all privileges on table public.scholar_inbox_sync from anon, authenticated;
revoke all privileges on table public.scholar_inbox_sync from service_role;
grant select, insert, update on table public.scholar_inbox_sync to service_role;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'scholar_inbox_sync'
      and policyname = 'Deny direct client access'
  ) then
    create policy "Deny direct client access" on public.scholar_inbox_sync
      for all to anon, authenticated using (false) with check (false);
  end if;
end
$$;

-- Notes the rating Scholar Inbox should have whenever a paper's verdict
-- changes.
--
-- Only a verdict the owner gave for that one paper is passed on: in the app,
-- on a Telegram card or through the browser extension. "Skip all" under a
-- list (telegram_bulk) and verdicts from before this table existed are not;
-- the owner can send those with a button. A source this function does not
-- know is not passed on either.
create or replace function public.note_scholar_inbox_rating()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  wanted smallint;
begin
  if tg_op = 'UPDATE' then
    if new.verdict is not distinct from old.verdict
      and new.verdict_source is not distinct from old.verdict_source
    then
      return null;
    end if;
  end if;

  if new.verdict is null then
    -- The verdict was taken back. There is something to undo only where a
    -- rating was sent; one that still waits is simply dropped.
    update public.scholar_inbox_sync as sync
    set
      wanted_rating = 0,
      wanted_at = now(),
      status = case
        when coalesce(sync.sent_rating, 0) = 0 then 'synced'
        else 'waiting'
      end,
      send_after = case
        when coalesce(sync.sent_rating, 0) = 0 then null
        else now() + interval '10 minutes'
      end,
      attempts = 0,
      first_attempt_at = null,
      last_error = null,
      updated_at = now()
    where sync.paper_id = new.id
      and sync.wanted_rating <> 0;

    return null;
  end if;

  if new.verdict_source is null
    or new.verdict_source not in ('web', 'telegram', 'extension')
  then
    return null;
  end if;

  wanted := case new.verdict when 'save' then 1 else -1 end;

  insert into public.scholar_inbox_sync as sync (
    paper_id, wanted_rating, wanted_at, status, send_after
  )
  values (new.id, wanted, now(), 'waiting', now() + interval '10 minutes')
  on conflict (paper_id) do update
  set
    wanted_rating = excluded.wanted_rating,
    wanted_at = excluded.wanted_at,
    -- Deciding again what Scholar Inbox already has needs no request.
    status = case
      when excluded.wanted_rating = coalesce(sync.sent_rating, 0) then 'synced'
      else 'waiting'
    end,
    send_after = case
      when excluded.wanted_rating = coalesce(sync.sent_rating, 0) then null
      else excluded.send_after
    end,
    attempts = 0,
    first_attempt_at = null,
    last_error = null,
    updated_at = now()
  -- The same decision given again, from another place, changes nothing.
  where sync.wanted_rating <> excluded.wanted_rating;

  return null;
end;
$$;

drop trigger if exists papers_note_scholar_inbox_rating on public.papers;
create trigger papers_note_scholar_inbox_rating
  after insert or update of verdict, verdict_source on public.papers
  for each row
  execute function public.note_scholar_inbox_rating();

-- True while sending is paused: after repeated failures, until the owner
-- resumes it in the app. Kept in app_settings under 'scholar_inbox'.
create or replace function public.scholar_inbox_sync_is_paused()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (
      select settings.value ->> 'pausedAt' is not null
      from public.app_settings as settings
      where settings.key = 'scholar_inbox'
    ),
    false
  );
$$;

-- Hands out the ratings whose time has come, at most p_limit of them, and
-- moves each one's time ahead by p_lease. Two workers therefore never send
-- the same rating at once, and a worker that dies leaves its ratings due
-- again after the lease.
create or replace function public.claim_scholar_inbox_ratings(
  p_limit integer default 10,
  p_lease interval default interval '5 minutes'
)
returns setof public.scholar_inbox_sync
language sql
volatile
security invoker
set search_path = ''
as $$
  update public.scholar_inbox_sync as sync
  set
    send_after = now() + p_lease,
    updated_at = now()
  where sync.paper_id in (
    select due.paper_id
    from public.scholar_inbox_sync as due
    where due.status = 'waiting'
      and due.send_after <= now()
    order by due.send_after
    limit greatest(p_limit, 0)
    for update skip locked
  )
  returning sync.*;
$$;

-- Records that Scholar Inbox was given a rating. If the owner decided again
-- while the request was on its way, the newer decision stays queued for ten
-- minutes after it was made.
create or replace function public.record_scholar_inbox_rating_sent(
  p_paper_id uuid,
  p_rating smallint,
  p_scholar_paper_id text default null
)
returns setof public.scholar_inbox_sync
language sql
volatile
security invoker
set search_path = ''
as $$
  update public.scholar_inbox_sync as sync
  set
    sent_rating = p_rating,
    sent_at = now(),
    scholar_paper_id = coalesce(p_scholar_paper_id, sync.scholar_paper_id),
    status = case
      when sync.wanted_rating = p_rating then 'synced'
      else 'waiting'
    end,
    send_after = case
      when sync.wanted_rating = p_rating then null
      else greatest(sync.wanted_at + interval '10 minutes', now())
    end,
    attempts = 0,
    first_attempt_at = null,
    last_error = null,
    updated_at = now()
  where sync.paper_id = p_paper_id
  returning sync.*;
$$;

-- The button "send the verdicts Scholar Inbox does not have": queues every
-- verdict given for a single paper that was never sent because it is older
-- than this table, and every rating (or removal of one) that came due during
-- a dry run or while sync was off. Returns how many were queued. They are
-- sent at the next run, without the ten minutes.
create or replace function public.queue_unsent_scholar_inbox_ratings()
returns integer
language sql
volatile
security invoker
set search_path = ''
as $$
  with older as (
    insert into public.scholar_inbox_sync (
      paper_id, wanted_rating, wanted_at, status, send_after
    )
    select
      papers.id,
      case papers.verdict when 'save' then 1 else -1 end,
      coalesce(papers.verdict_at, now()),
      'waiting',
      now()
    from public.papers as papers
    where papers.verdict is not null
      and papers.verdict_source is distinct from 'telegram_bulk'
    on conflict (paper_id) do nothing
    returning 1
  ),
  recorded as (
    update public.scholar_inbox_sync as sync
    set
      status = 'waiting',
      send_after = now(),
      attempts = 0,
      first_attempt_at = null,
      last_error = null,
      updated_at = now()
    where sync.status in ('logged', 'off')
      and sync.wanted_rating <> coalesce(sync.sent_rating, 0)
    returning 1
  )
  select
    (select count(*) from older)::integer
    + (select count(*) from recorded)::integer;
$$;

revoke execute on function public.note_scholar_inbox_rating()
  from public, anon, authenticated;
revoke execute on function public.scholar_inbox_sync_is_paused()
  from public, anon, authenticated;
revoke execute on function public.claim_scholar_inbox_ratings(integer, interval)
  from public, anon, authenticated;
revoke execute on function public.record_scholar_inbox_rating_sent(uuid, smallint, text)
  from public, anon, authenticated;
revoke execute on function public.queue_unsent_scholar_inbox_ratings()
  from public, anon, authenticated;

grant execute on function public.claim_scholar_inbox_ratings(integer, interval)
  to service_role;
grant execute on function public.record_scholar_inbox_rating_sent(uuid, smallint, text)
  to service_role;
grant execute on function public.queue_unsent_scholar_inbox_ratings()
  to service_role;

-- The heartbeat also wakes the worker for a rating whose time has come,
-- unless sending is paused. Otherwise as before: a job whose time has come,
-- or a job whose worker stopped reporting.
create or replace function public.paper_worker_has_due_work(
  p_stale_before timestamptz default (now() - interval '7 minutes')
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select
    exists (
      select 1
      from public.paper_processing_jobs as jobs
      where
        (jobs.status = 'pending' and jobs.run_after <= now())
        or (jobs.status = 'processing' and jobs.locked_at < p_stale_before)
    )
    or (
      not public.scholar_inbox_sync_is_paused()
      and exists (
        select 1
        from public.scholar_inbox_sync as sync
        where sync.status = 'waiting'
          and sync.send_after <= now()
      )
    );
$$;
