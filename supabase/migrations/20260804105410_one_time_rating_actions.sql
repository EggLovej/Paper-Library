create table if not exists public.paper_rating_actions (
  nonce uuid primary key,
  paper_id uuid not null references public.papers(id) on delete cascade,
  rating text not null
    constraint paper_rating_actions_rating_check
    check (rating in ('interested', 'maybe', 'not_interested', 'read_later')),
  expires_at timestamptz not null,
  consumed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists paper_rating_actions_expires_idx
on public.paper_rating_actions (expires_at);

alter table public.paper_rating_actions enable row level security;
revoke all privileges on table public.paper_rating_actions
  from anon, authenticated;
grant select, insert, update, delete on table public.paper_rating_actions
  to service_role;

create policy "Deny direct client access"
on public.paper_rating_actions
for all to anon, authenticated
using (false)
with check (false);

create or replace function public.consume_paper_rating_action(
  p_paper_id uuid,
  p_rating text,
  p_nonce uuid,
  p_expires_at timestamptz
)
returns table (
  outcome text,
  paper_id uuid,
  rating text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  selected_paper_id uuid;
  inserted_nonce uuid;
  consumed_at timestamptz := clock_timestamp();
begin
  if p_rating not in ('interested', 'maybe', 'not_interested', 'read_later') then
    return query select 'invalid_rating'::text, null::uuid, null::text;
    return;
  end if;

  if p_expires_at <= consumed_at then
    return query select 'expired'::text, null::uuid, null::text;
    return;
  end if;

  select papers.id
  into selected_paper_id
  from public.papers as papers
  where papers.id = p_paper_id
  for update;

  if selected_paper_id is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;

  insert into public.paper_rating_actions (
    nonce,
    paper_id,
    rating,
    expires_at,
    consumed_at
  ) values (
    p_nonce,
    p_paper_id,
    p_rating,
    p_expires_at,
    consumed_at
  )
  on conflict (nonce) do nothing
  returning nonce into inserted_nonce;

  if inserted_nonce is null then
    return query select 'replayed'::text, null::uuid, null::text;
    return;
  end if;

  update public.papers
  set rating = p_rating, updated_at = consumed_at
  where id = selected_paper_id;

  return query select 'updated'::text, selected_paper_id, p_rating;
end;
$$;

revoke execute on function public.consume_paper_rating_action(
  uuid, text, uuid, timestamptz
) from public, anon, authenticated;
grant execute on function public.consume_paper_rating_action(
  uuid, text, uuid, timestamptz
) to service_role;
