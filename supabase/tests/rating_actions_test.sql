begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(9);

insert into public.papers (
  id,
  arxiv_id,
  url,
  processing_status
) values (
  '13000000-0000-0000-0000-000000000001',
  '2608.30001',
  'https://arxiv.org/pdf/2608.30001',
  'completed'
);

create temporary table first_action as
select *
from public.consume_paper_rating_action(
  '13000000-0000-0000-0000-000000000001',
  'interested',
  '43000000-0000-4000-8000-000000000001',
  now() + interval '1 hour'
);

select is(
  (select outcome from first_action),
  'updated',
  'a valid action is consumed'
);
select is(
  (
    select rating
    from public.papers
    where id = '13000000-0000-0000-0000-000000000001'
  ),
  'interested',
  'consuming the action updates the paper'
);
select is(
  (
    select count(*)::integer
    from public.paper_rating_actions
    where nonce = '43000000-0000-4000-8000-000000000001'
  ),
  1,
  'the consumed nonce is persisted'
);

create temporary table replayed_action as
select *
from public.consume_paper_rating_action(
  '13000000-0000-0000-0000-000000000001',
  'interested',
  '43000000-0000-4000-8000-000000000001',
  now() + interval '1 hour'
);

select is(
  (select outcome from replayed_action),
  'replayed',
  'a consumed nonce cannot be replayed'
);
select is(
  (
    select count(*)::integer
    from public.paper_rating_actions
    where nonce = '43000000-0000-4000-8000-000000000001'
  ),
  1,
  'replay does not create another action record'
);

create temporary table expired_action as
select *
from public.consume_paper_rating_action(
  '13000000-0000-0000-0000-000000000001',
  'maybe',
  '43000000-0000-4000-8000-000000000002',
  now() - interval '1 second'
);

select is(
  (select outcome from expired_action),
  'expired',
  'the database rejects an expired action'
);
select is(
  (
    select rating
    from public.papers
    where id = '13000000-0000-0000-0000-000000000001'
  ),
  'interested',
  'an expired action cannot change the paper'
);
select is(
  (
    select count(*)::integer
    from public.paper_rating_actions
    where nonce = '43000000-0000-4000-8000-000000000002'
  ),
  0,
  'an expired nonce is not consumed'
);

create temporary table missing_paper_action as
select *
from public.consume_paper_rating_action(
  '13000000-0000-0000-0000-000000000099',
  'interested',
  '43000000-0000-4000-8000-000000000003',
  now() + interval '1 hour'
);

select is(
  (select outcome from missing_paper_action),
  'not_found',
  'an action cannot be consumed for a missing paper'
);

select * from finish();
rollback;
