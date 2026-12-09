begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(17);

select has_column('public', 'papers', 'verdict', 'a paper has a verdict');
select has_column('public', 'papers', 'snoozed_until', 'a paper can be put off until later');
select has_column('public', 'papers', 'telegram_message_id', 'a paper remembers its Telegram card');
select hasnt_column('public', 'papers_public', 'rating', 'visitors do not see the old rating');
select hasnt_column('public', 'papers_public', 'verdict', 'visitors do not see the verdict');

insert into public.papers (id, arxiv_id, url, processing_status)
values ('70000000-0000-0000-0000-000000000001', '2612.20001', 'https://arxiv.org/pdf/2612.20001', 'completed');

select is(
  (select verdict from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  null,
  'a new paper waits for a decision'
);
select lives_ok(
  $$update public.papers set verdict = 'save', verdict_at = now(), verdict_source = 'telegram' where id = '70000000-0000-0000-0000-000000000001'$$,
  'a paper can be saved from Telegram'
);
select lives_ok(
  $$update public.papers set verdict = 'skip', verdict_source = 'telegram_bulk' where id = '70000000-0000-0000-0000-000000000001'$$,
  'a paper can be skipped together with others'
);
select throws_ok(
  $$update public.papers set verdict = 'maybe' where id = '70000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'a verdict other than save and skip is rejected'
);
select throws_ok(
  $$update public.papers set verdict_source = 'carrier pigeon' where id = '70000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'an unknown source of a verdict is rejected'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.telegram_updates'::regclass),
  'the record of Telegram updates is protected by row level security'
);
select table_privs_are('public', 'telegram_updates', 'anon', array[]::text[], 'anon has no access to the record of updates');
select table_privs_are('public', 'telegram_updates', 'authenticated', array[]::text[], 'authenticated has no access to the record of updates');
select table_privs_are(
  'public', 'telegram_updates', 'service_role', array['SELECT', 'INSERT', 'DELETE'],
  'the server records updates, looks them up and clears old ones'
);

select lives_ok(
  $$insert into public.telegram_updates (update_id) values (900001)$$,
  'an update is recorded the first time it arrives'
);
select throws_ok(
  $$insert into public.telegram_updates (update_id) values (900001)$$,
  '23505', null,
  'the same update cannot be recorded twice'
);
select is(
  (select count(*)::int from public.telegram_updates where update_id = 900001),
  1,
  'so a second delivery leaves one record'
);

select * from finish();
rollback;
