begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(42);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.scholar_inbox_sync'::regclass),
  'the ratings for Scholar Inbox are protected by row level security'
);
select table_privs_are('public', 'scholar_inbox_sync', 'anon', array[]::text[], 'anon has no access to the ratings');
select table_privs_are('public', 'scholar_inbox_sync', 'authenticated', array[]::text[], 'authenticated has no access to the ratings');
select table_privs_are(
  'public', 'scholar_inbox_sync', 'service_role', array['SELECT', 'INSERT', 'UPDATE'],
  'the server reads and writes the ratings'
);

insert into public.papers (id, arxiv_id, url, processing_status) values
  ('80000000-0000-0000-0000-000000000001', '2612.30001', 'https://arxiv.org/pdf/2612.30001', 'completed'),
  ('80000000-0000-0000-0000-000000000002', '2612.30002', 'https://arxiv.org/pdf/2612.30002', 'completed'),
  ('80000000-0000-0000-0000-000000000003', '2612.30003', 'https://arxiv.org/pdf/2612.30003', 'completed'),
  ('80000000-0000-0000-0000-000000000004', '2612.30004', 'https://arxiv.org/pdf/2612.30004', 'completed'),
  ('80000000-0000-0000-0000-000000000005', '2612.30005', 'https://arxiv.org/pdf/2612.30005', 'completed');

select is(
  (select count(*)::int from public.scholar_inbox_sync),
  0,
  'a paper without a verdict has no rating to send'
);

-- A verdict given for one paper is noted, to be sent ten minutes later.
update public.papers
set verdict = 'save', verdict_at = now(), verdict_source = 'web'
where id = '80000000-0000-0000-0000-000000000001';

select results_eq(
  $$select wanted_rating::int, status, send_after, sent_rating::int
    from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  $$values (1, 'waiting', now() + interval '10 minutes', null::int)$$,
  'saving a paper queues a thumbs-up for ten minutes later'
);

update public.scholar_inbox_sync
set wanted_at = now() - interval '3 minutes', send_after = now() + interval '7 minutes'
where paper_id = '80000000-0000-0000-0000-000000000001';
update public.papers
set verdict_source = 'telegram'
where id = '80000000-0000-0000-0000-000000000001';

select is(
  (select send_after from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000001'),
  now() + interval '7 minutes',
  'the same decision given again from another place does not start the wait anew'
);

update public.papers
set verdict = null, verdict_at = null, verdict_source = null
where id = '80000000-0000-0000-0000-000000000001';

select results_eq(
  $$select wanted_rating::int, status, send_after
    from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  $$values (0, 'synced', null::timestamptz)$$,
  'a verdict taken back before it was sent leaves nothing to send'
);

update public.papers
set verdict = 'skip', verdict_at = now(), verdict_source = 'telegram'
where id = '80000000-0000-0000-0000-000000000001';

select results_eq(
  $$select wanted_rating::int, status from public.scholar_inbox_sync
    where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  $$values (-1, 'waiting')$$,
  'skipping a paper on its Telegram card queues a thumbs-down'
);

-- Before its time a rating is not handed out.
select is(
  (select count(*)::int from public.claim_scholar_inbox_ratings()),
  0,
  'a rating that still waits out its ten minutes is not handed out'
);
select is(public.paper_worker_has_due_work(), false, 'and does not wake the worker');

update public.scholar_inbox_sync
set send_after = now() - interval '1 minute'
where paper_id = '80000000-0000-0000-0000-000000000001';

select is(public.paper_worker_has_due_work(), true, 'a rating whose time has come wakes the worker');

insert into public.app_settings (key, value)
values ('scholar_inbox', '{"pausedAt": "2026-12-26T10:00:00Z", "pauseReason": "test"}'::jsonb);
select is(public.scholar_inbox_sync_is_paused(), true, 'sending can be paused');
select is(public.paper_worker_has_due_work(), false, 'while sending is paused a due rating does not wake the worker');

update public.app_settings set value = '{"consecutiveFailures": 0}'::jsonb where key = 'scholar_inbox';
select is(public.scholar_inbox_sync_is_paused(), false, 'and resumed');

select results_eq(
  $$select paper_id, wanted_rating::int from public.claim_scholar_inbox_ratings()$$,
  $$values ('80000000-0000-0000-0000-000000000001'::uuid, -1)$$,
  'a rating whose time has come is handed out'
);
select is(
  (select send_after from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000001'),
  now() + interval '5 minutes',
  'and is held for five minutes'
);
select is(
  (select count(*)::int from public.claim_scholar_inbox_ratings()),
  0,
  'so a second worker does not get the same rating'
);

select results_eq(
  $$select status, sent_rating::int, send_after, scholar_paper_id
    from public.record_scholar_inbox_rating_sent('80000000-0000-0000-0000-000000000001', (-1)::smallint, '4159382')$$,
  $$values ('synced', -1, null::timestamptz, '4159382')$$,
  'a sent rating is recorded with the paper''s number at Scholar Inbox'
);

-- Deciding again after the rating was sent.
update public.papers
set verdict = null, verdict_at = null, verdict_source = null
where id = '80000000-0000-0000-0000-000000000001';

select results_eq(
  $$select wanted_rating::int, status, send_after, scholar_paper_id
    from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  $$values (0, 'waiting', now() + interval '10 minutes', '4159382')$$,
  'taking back a verdict that was sent queues the removal of the rating'
);

update public.papers
set verdict = 'save', verdict_at = now(), verdict_source = 'extension'
where id = '80000000-0000-0000-0000-000000000001';

select results_eq(
  $$select wanted_rating::int, status from public.scholar_inbox_sync
    where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  $$values (1, 'waiting')$$,
  'a paper saved through the extension queues a thumbs-up'
);

update public.papers
set verdict = 'skip', verdict_source = 'web'
where id = '80000000-0000-0000-0000-000000000001';

select results_eq(
  $$select wanted_rating::int, status, send_after from public.scholar_inbox_sync
    where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  $$values (-1, 'synced', null::timestamptz)$$,
  'deciding again what Scholar Inbox already has needs no request'
);

-- A newer decision while a request is on its way.
update public.papers
set verdict = 'save', verdict_source = 'web'
where id = '80000000-0000-0000-0000-000000000001';
update public.scholar_inbox_sync
set wanted_at = now() - interval '4 minutes'
where paper_id = '80000000-0000-0000-0000-000000000001';

select results_eq(
  $$select status, sent_rating::int, wanted_rating::int, send_after
    from public.record_scholar_inbox_rating_sent('80000000-0000-0000-0000-000000000001', 0::smallint)$$,
  $$values ('waiting', 0, 1, now() + interval '6 minutes')$$,
  'a newer decision stays queued when an older rating has just been sent'
);

-- Verdicts that are not passed on.
update public.papers
set verdict = 'skip', verdict_at = now(), verdict_source = 'telegram_bulk'
where id = '80000000-0000-0000-0000-000000000002';
update public.papers
set verdict = 'save', verdict_at = now() - interval '9 days', verdict_source = 'migration'
where id = '80000000-0000-0000-0000-000000000003';
update public.papers
set verdict_at = now(), verdict_source = 'telegram', snoozed_until = now() + interval '7 days'
where id = '80000000-0000-0000-0000-000000000004';

select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000002'),
  0,
  'papers skipped together are not passed on'
);
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000003'),
  0,
  'a verdict from before the sync is not passed on by itself'
);
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000004'),
  0,
  'putting a paper off until later sends nothing'
);

insert into public.papers (id, arxiv_id, url, processing_status, verdict, verdict_at, verdict_source)
values ('80000000-0000-0000-0000-000000000006', '2612.30006', 'https://arxiv.org/pdf/2612.30006', 'pending', 'save', now(), 'extension');

select is(
  (select wanted_rating::int from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000006'),
  1,
  'a paper that is added with a verdict queues its rating as well'
);

-- The button that sends the verdicts Scholar Inbox does not have.
update public.papers
set verdict = 'skip', verdict_at = now(), verdict_source = 'web'
where id = '80000000-0000-0000-0000-000000000005';
update public.scholar_inbox_sync
set status = 'logged', send_after = null
where paper_id = '80000000-0000-0000-0000-000000000005';
update public.scholar_inbox_sync
set status = 'not_found', send_after = null
where paper_id = '80000000-0000-0000-0000-000000000006';
-- A thumbs-up was sent; the verdict was then taken back while sync was off.
insert into public.papers (id, arxiv_id, url, processing_status)
values ('80000000-0000-0000-0000-000000000007', '2612.30007', 'https://arxiv.org/pdf/2612.30007', 'pending');
insert into public.scholar_inbox_sync (paper_id, wanted_rating, status, send_after, sent_rating, sent_at)
values ('80000000-0000-0000-0000-000000000007', 0, 'off', null, 1, now() - interval '2 days');

select is(
  public.queue_unsent_scholar_inbox_ratings(),
  3,
  'the button queues the older verdict and what a dry run or a switched-off sync only recorded'
);
select results_eq(
  $$select wanted_rating::int, status, send_after
    from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000007'$$,
  $$values (0, 'waiting', now())$$,
  'a removal that was never sent is queued although the paper has no verdict any more'
);
select results_eq(
  $$select wanted_rating::int, status, send_after, wanted_at
    from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000003'$$,
  $$values (1, 'waiting', now(), now() - interval '9 days')$$,
  'an older verdict is queued to be sent at once'
);
select results_eq(
  $$select wanted_rating::int, status, send_after
    from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000005'$$,
  $$values (-1, 'waiting', now())$$,
  'a rating that a dry run recorded is queued again'
);
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000002'),
  0,
  'the button leaves papers that were skipped together alone'
);
select is(
  (select status from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000006'),
  'not_found',
  'and a paper Scholar Inbox does not know'
);
select is(
  (select status from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000001'),
  'waiting',
  'and a rating that already waits'
);
select is(public.queue_unsent_scholar_inbox_ratings(), 0, 'pressing the button again queues nothing more');

select results_eq(
  $$select paper_id from public.claim_scholar_inbox_ratings(1)$$,
  $$values ('80000000-0000-0000-0000-000000000003'::uuid)$$,
  'ratings are handed out oldest first, as many as asked for'
);

-- Rules the table keeps.
select throws_ok(
  $$update public.scholar_inbox_sync set wanted_rating = 2 where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'a rating other than up, down and none is rejected'
);
select throws_ok(
  $$update public.scholar_inbox_sync set status = 'waiting', send_after = null where paper_id = '80000000-0000-0000-0000-000000000006'$$,
  '23514', null,
  'a waiting rating needs a time to be sent'
);
select throws_ok(
  $$update public.scholar_inbox_sync set status = 'synced' where paper_id = '80000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'a settled rating has no time to be sent'
);

delete from public.papers where id = '80000000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '80000000-0000-0000-0000-000000000001'),
  0,
  'deleting a paper removes its rating'
);

select function_privs_are(
  'public', 'claim_scholar_inbox_ratings', array['integer', 'interval'], 'anon', array[]::text[],
  'anon cannot hand out ratings'
);
select function_privs_are(
  'public', 'queue_unsent_scholar_inbox_ratings', array[]::text[], 'authenticated', array[]::text[],
  'authenticated cannot queue ratings'
);

select * from finish();
rollback;
