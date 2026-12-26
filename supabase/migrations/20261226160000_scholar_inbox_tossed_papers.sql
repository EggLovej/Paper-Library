-- Tossing a paper deletes it, and tells Scholar Inbox that the owner is not
-- interested: a thumbs-down, sent like any other rating.
--
-- The paper is gone by the time the rating is sent, so its row in
-- scholar_inbox_sync has to outlive it and carry what is needed to find the
-- paper at Scholar Inbox. Until now the row was deleted with the paper.

alter table public.scholar_inbox_sync
  drop constraint if exists scholar_inbox_sync_paper_id_fkey;

alter table public.scholar_inbox_sync
  add column if not exists tossed_at timestamptz,
  add column if not exists arxiv_id text,
  add column if not exists title text,
  add column if not exists source_paper_id text;

alter table public.scholar_inbox_sync
  drop constraint if exists scholar_inbox_sync_tossed_check;
alter table public.scholar_inbox_sync
  add constraint scholar_inbox_sync_tossed_check
  check (tossed_at is null or arxiv_id is not null);

comment on column public.scholar_inbox_sync.paper_id is
  'The paper. For a tossed paper, the id it had: the paper itself is deleted.';
comment on column public.scholar_inbox_sync.tossed_at is
  'When the paper was tossed. Set only while its rating is kept without the paper.';
comment on column public.scholar_inbox_sync.arxiv_id is
  'For a tossed paper: its arXiv id, to find it at Scholar Inbox.';
comment on column public.scholar_inbox_sync.title is
  'For a tossed paper: its title, to find it at Scholar Inbox and to show it to the owner.';
comment on column public.scholar_inbox_sync.source_paper_id is
  'For a tossed paper: the reference its digest gave for it, if it came from one.';

-- A paper that is deleted takes its rating with it, as before, unless the
-- paper was tossed and the rating is still owed to Scholar Inbox. The server
-- may not delete ratings itself, so this runs with the owner's rights.
create or replace function public.drop_scholar_inbox_rating_of_deleted_paper()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.scholar_inbox_sync as sync
  where sync.paper_id = old.id
    and sync.tossed_at is null;

  return null;
end;
$$;

drop trigger if exists papers_drop_scholar_inbox_rating on public.papers;
create trigger papers_drop_scholar_inbox_rating
  after delete on public.papers
  for each row
  execute function public.drop_scholar_inbox_rating_of_deleted_paper();

-- Tosses a paper: notes a thumbs-down for Scholar Inbox and deletes the
-- paper, in one step. Answers whether there was such a paper.
--
-- The thumbs-down waits ten minutes like every rating. Where Scholar Inbox
-- already has a thumbs-down from this app there is nothing to send, and the
-- row goes with the paper. A thumbs-down that is already on its way keeps
-- its time.
create or replace function public.toss_paper(p_paper_id uuid)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  tossed_arxiv_id text;
  tossed_title text;
  tossed_source_paper_id text;
begin
  select papers.arxiv_id, papers.title, papers.source_paper_id
  into tossed_arxiv_id, tossed_title, tossed_source_paper_id
  from public.papers as papers
  where papers.id = p_paper_id
  for update;

  if not found then
    return false;
  end if;

  insert into public.scholar_inbox_sync as sync (
    paper_id, wanted_rating, wanted_at, status, send_after,
    tossed_at, arxiv_id, title, source_paper_id
  )
  values (
    p_paper_id, -1, now(), 'waiting', now() + interval '10 minutes',
    now(), tossed_arxiv_id, tossed_title, tossed_source_paper_id
  )
  on conflict (paper_id) do update
  set
    wanted_rating = -1,
    wanted_at = case
      when sync.status = 'waiting' and sync.wanted_rating = -1 then sync.wanted_at
      else excluded.wanted_at
    end,
    status = case
      when coalesce(sync.sent_rating, 0) = -1 then 'synced'
      else 'waiting'
    end,
    send_after = case
      when coalesce(sync.sent_rating, 0) = -1 then null
      when sync.status = 'waiting' and sync.wanted_rating = -1 then sync.send_after
      else excluded.send_after
    end,
    attempts = case
      when sync.status = 'waiting' and sync.wanted_rating = -1 then sync.attempts
      else 0
    end,
    first_attempt_at = case
      when sync.status = 'waiting' and sync.wanted_rating = -1 then sync.first_attempt_at
      else null
    end,
    last_error = case
      when sync.status = 'waiting' and sync.wanted_rating = -1 then sync.last_error
      else null
    end,
    tossed_at = case
      when coalesce(sync.sent_rating, 0) = -1 then null
      else excluded.tossed_at
    end,
    arxiv_id = excluded.arxiv_id,
    title = excluded.title,
    source_paper_id = excluded.source_paper_id,
    updated_at = now();

  delete from public.papers as papers
  where papers.id = p_paper_id;

  return true;
end;
$$;

revoke execute on function public.drop_scholar_inbox_rating_of_deleted_paper()
  from public, anon, authenticated;
revoke execute on function public.toss_paper(uuid)
  from public, anon, authenticated;

grant execute on function public.toss_paper(uuid) to service_role;
