begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(27);

select function_privs_are(
  'public', 'toss_paper', array['uuid'], 'anon', array[]::text[],
  'anon cannot toss a paper'
);
select function_privs_are(
  'public', 'toss_paper', array['uuid'], 'authenticated', array[]::text[],
  'authenticated cannot toss a paper'
);
select function_privs_are(
  'public', 'toss_paper', array['uuid'], 'service_role', array['EXECUTE'],
  'the server can toss a paper'
);

insert into public.papers (id, arxiv_id, url, processing_status, title, source, source_paper_id) values
  ('81000000-0000-0000-0000-000000000001', '2612.31001', 'https://arxiv.org/pdf/2612.31001', 'completed', 'Tossed Without a Verdict', 'scholar_inbox', '4159382'),
  ('81000000-0000-0000-0000-000000000002', '2612.31002', 'https://arxiv.org/pdf/2612.31002', 'completed', 'Tossed After a Sent Skip', 'scholar_inbox', '4159383'),
  ('81000000-0000-0000-0000-000000000003', '2612.31003', 'https://arxiv.org/pdf/2612.31003', 'completed', 'Tossed After a Sent Save', null, null),
  ('81000000-0000-0000-0000-000000000004', '2612.31004', 'https://arxiv.org/pdf/2612.31004', 'completed', 'Tossed While Its Skip Waits', null, null),
  ('81000000-0000-0000-0000-000000000005', '2612.31005', 'https://arxiv.org/pdf/2612.31005', 'completed', 'Tossed After a Dry Run', null, null),
  ('81000000-0000-0000-0000-000000000006', '2612.31006', 'https://arxiv.org/pdf/2612.31006', 'completed', 'Tossed After It Was Not Found', null, null),
  ('81000000-0000-0000-0000-000000000007', '2612.31007', 'https://arxiv.org/pdf/2612.31007', 'completed', 'Tossed After Skip All', null, null),
  ('81000000-0000-0000-0000-000000000008', '2612.31008', 'https://arxiv.org/pdf/2612.31008', 'completed', 'Deleted Another Way', null, null),
  ('81000000-0000-0000-0000-000000000009', '2612.31009', 'https://arxiv.org/pdf/2612.31009', 'completed', 'Tossed by the Server', null, null),
  ('81000000-0000-0000-0000-000000000010', '2612.31010', 'https://arxiv.org/pdf/2612.31010', 'completed', 'Tossed by the Server After a Sent Skip', null, null),
  ('81000000-0000-0000-0000-000000000011', '2612.31011', 'https://arxiv.org/pdf/2612.31011', 'completed', 'Kept', null, null);

-- A paper nobody decided on.
select is(
  public.toss_paper('81000000-0000-0000-0000-000000000001'),
  true,
  'tossing a paper answers that it was there'
);
select is(
  (select count(*)::int from public.papers where id = '81000000-0000-0000-0000-000000000001'),
  0,
  'a tossed paper is deleted'
);
select results_eq(
  $$select wanted_rating::int, status, send_after, sent_rating::int, tossed_at, arxiv_id, title, source_paper_id
    from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000001'$$,
  $$values (-1, 'waiting', now() + interval '10 minutes', null::int, now(), '2612.31001', 'Tossed Without a Verdict', '4159382')$$,
  'its thumbs-down waits ten minutes and carries what finds the paper'
);
select is(
  public.toss_paper('81000000-0000-0000-0000-000000000001'),
  false,
  'a paper that is gone cannot be tossed again'
);

-- Scholar Inbox already has the thumbs-down.
update public.papers set verdict = 'skip', verdict_at = now(), verdict_source = 'web'
where id = '81000000-0000-0000-0000-000000000002';
do $$ begin perform public.record_scholar_inbox_rating_sent('81000000-0000-0000-0000-000000000002', -1::smallint, '4159383'); end $$;
select is(
  public.toss_paper('81000000-0000-0000-0000-000000000002'),
  true,
  'a paper whose thumbs-down was sent can be tossed'
);
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000002'),
  0,
  'nothing is owed for it, so its rating goes with the paper'
);

-- Scholar Inbox has a thumbs-up.
update public.papers set verdict = 'save', verdict_at = now(), verdict_source = 'web'
where id = '81000000-0000-0000-0000-000000000003';
do $$ begin perform public.record_scholar_inbox_rating_sent('81000000-0000-0000-0000-000000000003', 1::smallint, '333'); end $$;
do $$ begin perform public.toss_paper('81000000-0000-0000-0000-000000000003'); end $$;
select results_eq(
  $$select wanted_rating::int, status, send_after, sent_rating::int, scholar_paper_id, tossed_at is not null
    from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000003'$$,
  $$values (-1, 'waiting', now() + interval '10 minutes', 1, '333', true)$$,
  'tossing a saved paper turns its thumbs-up into a thumbs-down'
);

-- A thumbs-down is already on its way, after two failed tries.
update public.papers set verdict = 'skip', verdict_at = now(), verdict_source = 'telegram'
where id = '81000000-0000-0000-0000-000000000004';
update public.scholar_inbox_sync
set send_after = now() + interval '3 minutes', attempts = 2,
    first_attempt_at = now() - interval '1 hour', last_error = 'Scholar Inbox could not be reached.'
where paper_id = '81000000-0000-0000-0000-000000000004';
do $$ begin perform public.toss_paper('81000000-0000-0000-0000-000000000004'); end $$;
select results_eq(
  $$select wanted_rating::int, status, send_after, attempts, last_error, tossed_at
    from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000004'$$,
  $$values (-1, 'waiting', now() + interval '3 minutes', 2, 'Scholar Inbox could not be reached.', now())$$,
  'a thumbs-down that is already on its way keeps its time and is kept without the paper'
);

-- A dry run only recorded the thumbs-down.
update public.papers set verdict = 'skip', verdict_at = now(), verdict_source = 'web'
where id = '81000000-0000-0000-0000-000000000005';
update public.scholar_inbox_sync set status = 'logged', send_after = null
where paper_id = '81000000-0000-0000-0000-000000000005';
do $$ begin perform public.toss_paper('81000000-0000-0000-0000-000000000005'); end $$;
select results_eq(
  $$select wanted_rating::int, status, send_after, tossed_at is not null
    from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000005'$$,
  $$values (-1, 'waiting', now() + interval '10 minutes', true)$$,
  'a thumbs-down that was only recorded is owed again after a toss'
);

-- Scholar Inbox did not know the paper when it was saved.
update public.papers set verdict = 'save', verdict_at = now(), verdict_source = 'web'
where id = '81000000-0000-0000-0000-000000000006';
update public.scholar_inbox_sync
set status = 'not_found', send_after = null, attempts = 5, first_attempt_at = now() - interval '8 days'
where paper_id = '81000000-0000-0000-0000-000000000006';
do $$ begin perform public.toss_paper('81000000-0000-0000-0000-000000000006'); end $$;
select results_eq(
  $$select wanted_rating::int, status, send_after, attempts, first_attempt_at
    from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000006'$$,
  $$values (-1, 'waiting', now() + interval '10 minutes', 0, null::timestamptz)$$,
  'a toss starts the search for the paper afresh'
);

-- "Skip all" is never sent, a toss of one of those papers is.
update public.papers set verdict = 'skip', verdict_at = now(), verdict_source = 'telegram_bulk'
where id = '81000000-0000-0000-0000-000000000007';
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000007'),
  0,
  'a paper skipped with "Skip all" has no rating'
);
do $$ begin perform public.toss_paper('81000000-0000-0000-0000-000000000007'); end $$;
select results_eq(
  $$select wanted_rating::int, status from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000007'$$,
  $$values (-1, 'waiting')$$,
  'tossing it is a decision for that one paper and is sent'
);

-- A paper that is deleted without a toss.
update public.papers set verdict = 'save', verdict_at = now(), verdict_source = 'web'
where id = '81000000-0000-0000-0000-000000000008';
delete from public.papers where id = '81000000-0000-0000-0000-000000000008';
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000008'),
  0,
  'a paper deleted in any other way takes its rating with it'
);

-- The worker.
update public.scholar_inbox_sync set send_after = now() - interval '1 minute'
where paper_id = '81000000-0000-0000-0000-000000000001';
select is(
  public.paper_worker_has_due_work(),
  true,
  'a tossed paper''s rating wakes the worker when its time has come'
);
select results_eq(
  $$select paper_id, arxiv_id, title, source_paper_id, tossed_at is not null
    from public.claim_scholar_inbox_ratings(1)$$,
  $$values ('81000000-0000-0000-0000-000000000001'::uuid, '2612.31001', 'Tossed Without a Verdict', '4159382', true)$$,
  'it is handed out with what finds the paper'
);
do $$ begin perform public.record_scholar_inbox_rating_sent('81000000-0000-0000-0000-000000000001', -1::smallint, '4159382'); end $$;
select results_eq(
  $$select status, sent_rating::int, send_after, tossed_at is not null
    from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000001'$$,
  $$values ('synced', -1, null::timestamptz, true)$$,
  'once sent it stays as a record of the toss'
);

-- The button for what was never sent.
update public.scholar_inbox_sync set status = 'logged', send_after = null
where paper_id = '81000000-0000-0000-0000-000000000005';
select is(
  public.queue_unsent_scholar_inbox_ratings(),
  1,
  'the button also queues a tossed paper''s rating that was only recorded'
);
select results_eq(
  $$select status, send_after from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000005'$$,
  $$values ('waiting', now())$$,
  'it is sent at the next run'
);

-- With the server's own rights.
update public.papers set verdict = 'skip', verdict_at = now(), verdict_source = 'web'
where id = '81000000-0000-0000-0000-000000000010';
do $$ begin perform public.record_scholar_inbox_rating_sent('81000000-0000-0000-0000-000000000010', -1::smallint, '1010'); end $$;

set local role service_role;
do $$
begin
  perform public.toss_paper('81000000-0000-0000-0000-000000000009');
  perform public.toss_paper('81000000-0000-0000-0000-000000000010');
end
$$;
reset role;

select is(
  (select count(*)::int from public.papers
   where id in ('81000000-0000-0000-0000-000000000009', '81000000-0000-0000-0000-000000000010')),
  0,
  'the server deletes the papers it tosses'
);
select results_eq(
  $$select wanted_rating::int, status, arxiv_id from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000009'$$,
  $$values (-1, 'waiting', '2612.31009')$$,
  'the server notes the thumbs-down'
);
select is(
  (select count(*)::int from public.scholar_inbox_sync where paper_id = '81000000-0000-0000-0000-000000000010'),
  0,
  'a rating with nothing owed is removed although the server may not delete ratings'
);
select table_privs_are(
  'public', 'scholar_inbox_sync', 'service_role', array['SELECT', 'INSERT', 'UPDATE'],
  'the server still cannot delete ratings itself'
);

-- Rules the table keeps.
update public.papers set verdict = 'save', verdict_at = now(), verdict_source = 'web'
where id = '81000000-0000-0000-0000-000000000011';
select throws_ok(
  $$update public.scholar_inbox_sync set tossed_at = now() where paper_id = '81000000-0000-0000-0000-000000000011'$$,
  '23514', null,
  'a rating kept without its paper needs the paper''s arXiv id'
);
select is(
  (select count(*)::int from public.papers where id = '81000000-0000-0000-0000-000000000011'),
  1,
  'a paper that was not tossed is still there'
);

select * from finish();
rollback;
