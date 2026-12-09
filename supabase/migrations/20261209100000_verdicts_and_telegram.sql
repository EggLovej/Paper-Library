-- Rating a paper goes from four choices to two verdicts and a snooze, and a
-- paper can be announced and rated in Telegram:
--   verdict        'save' or 'skip'; empty while the paper waits for a decision
--   snoozed_until  "Later": the paper waits again once this moment has passed
-- The older rating column stays until the new interface replaces the old one.
-- Server code writes both through lib/verdicts.ts, which keeps them in step.

alter table public.papers
  add column if not exists verdict text,
  add column if not exists verdict_at timestamptz,
  add column if not exists verdict_source text,
  add column if not exists snoozed_until timestamptz,
  add column if not exists telegram_message_id bigint,
  add column if not exists telegram_sent_at timestamptz;

comment on column public.papers.verdict is
  'The owner''s decision: save or skip. Empty while the paper waits. Private.';
comment on column public.papers.verdict_source is
  'Where the verdict was given. telegram_bulk marks "Skip all", which is not passed on to Scholar Inbox.';
comment on column public.papers.snoozed_until is
  'Set by "Later". The paper waits for a decision again after this moment.';
comment on column public.papers.telegram_message_id is
  'The Telegram message that shows this paper''s card, so it can be updated.';
comment on column public.papers.telegram_sent_at is
  'When the paper was announced in Telegram, as a card or in the list of likely skips.';

alter table public.papers
  drop constraint if exists papers_verdict_check,
  add constraint papers_verdict_check
    check (verdict is null or verdict in ('save', 'skip')),
  drop constraint if exists papers_verdict_source_check,
  add constraint papers_verdict_source_check
    check (
      verdict_source is null
      or verdict_source in (
        'web', 'telegram', 'telegram_bulk', 'email', 'extension', 'migration'
      )
    );

-- The ratings given so far. "Save" and "Reading stack" become save, "Toss"
-- becomes skip. A paper on the "Maybe pile" waits for a decision again.
update public.papers
set
  verdict = case
    when rating in ('interested', 'read_later') then 'save'
    else 'skip'
  end,
  verdict_at = updated_at,
  verdict_source = 'migration'
where rating in ('interested', 'read_later', 'not_interested')
  and verdict is null;

-- Verdicts are private from now on, so the view for visitors loses the rating.
-- A view cannot lose a column in place: it is dropped and created again.
drop view if exists public.papers_public;

create view public.papers_public
with (security_invoker = true) as
select
  id,
  arxiv_id,
  url,
  title,
  authors,
  abstract,
  brief,
  tags,
  summary_overview,
  summary_overview_easy,
  summary_overview_caveman,
  summary_contributions,
  summary_contributions_easy,
  summary_contributions_caveman,
  summary_prior_work_delta,
  summary_prior_work_delta_easy,
  summary_prior_work_delta_caveman,
  summary_project_ideas,
  processing_status,
  processing_model,
  created_at
from public.papers;

revoke all privileges on table public.papers_public
  from anon, authenticated, service_role;
grant select on table public.papers_public to service_role;

-- Telegram delivers an update a second time when the first delivery got no
-- answer. Every update is recorded once, so the second delivery does nothing.
create table if not exists public.telegram_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);

alter table public.telegram_updates enable row level security;

revoke all privileges on table public.telegram_updates from anon, authenticated;
revoke all privileges on table public.telegram_updates from service_role;
grant select, insert, delete on table public.telegram_updates to service_role;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'telegram_updates'
      and policyname = 'Deny direct client access'
  ) then
    create policy "Deny direct client access" on public.telegram_updates
      for all to anon, authenticated using (false) with check (false);
  end if;
end
$$;
