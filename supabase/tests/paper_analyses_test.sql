begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.paper_analyses'::regclass),
  'analyses are protected by row level security'
);
select table_privs_are('public', 'paper_analyses', 'anon', array[]::text[], 'anon has no access to analyses');
select table_privs_are('public', 'paper_analyses', 'authenticated', array[]::text[], 'authenticated has no access to analyses');
select function_privs_are(
  'public', 'store_paper_analysis', array['uuid', 'text', 'jsonb', 'text', 'text[]', 'boolean'],
  'anon', array[]::text[], 'anon cannot store an analysis'
);
select function_privs_are(
  'public', 'store_paper_analysis', array['uuid', 'text', 'jsonb', 'text', 'text[]', 'boolean'],
  'service_role', array['EXECUTE'], 'the server can store an analysis'
);

-- A paper from before briefs existed: read by the earlier model, no brief.
insert into public.papers (id, arxiv_id, url, processing_status, processing_model, summary_overview, relevance_label, relevance_score)
values ('70000000-0000-0000-0000-000000000001', '2612.20001', 'https://arxiv.org/pdf/2612.20001', 'processing', 'gemini-2.5-flash', 'An earlier summary.', null, null);

-- An alternative model is asked first. With no brief yet, it becomes primary.
select is(
  public.store_paper_analysis(
    '70000000-0000-0000-0000-000000000001', 'gemini-2.5-flash',
    '{"tldr": "Gemini says."}'::jsonb, 'read-v1', array['retrieval'], false
  ),
  true,
  'the first analysis of a paper becomes its primary analysis'
);
select is(
  (select brief ->> 'tldr' from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  'Gemini says.',
  'the primary analysis is stored on the paper'
);
select is(
  (select processing_status || ' / ' || processing_model || ' / ' || array_to_string(tags, ',') from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  'completed / gemini-2.5-flash / retrieval',
  'the paper is marked as read by that model, with its tags'
);
select is(
  (select summary_overview from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  'An earlier summary.',
  'the earlier summary is left in place'
);

update public.papers
set relevance = '{"reason": "On your topic."}'::jsonb, relevance_label = 'read', relevance_score = 4, relevance_profile_version = 1
where id = '70000000-0000-0000-0000-000000000001';

-- The default model takes over as primary and the earlier analysis is kept.
select is(
  public.store_paper_analysis(
    '70000000-0000-0000-0000-000000000001', 'claude-opus-5-5',
    '{"tldr": "Claude says."}'::jsonb, 'read-v1', array['dense retrieval', 'matryoshka'], true
  ),
  true,
  'an analysis by the default model becomes the primary analysis'
);
select is(
  (select brief ->> 'tldr' || ' / ' || processing_model from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  'Claude says. / claude-opus-5-5',
  'the paper now carries the default model''s analysis'
);
select is(
  (select relevance_label from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  null,
  'a new primary analysis clears the relevance judged on the old one'
);
select is(
  (select count(*)::int from public.paper_analyses where paper_id = '70000000-0000-0000-0000-000000000001'),
  2,
  'both analyses are kept'
);

update public.papers
set relevance_label = 'skim', relevance_score = 3, relevance_profile_version = 1, processing_status = 'processing'
where id = '70000000-0000-0000-0000-000000000001';

-- The other model again: its own analysis is replaced, the primary stays.
select is(
  public.store_paper_analysis(
    '70000000-0000-0000-0000-000000000001', 'gemini-2.5-flash',
    '{"tldr": "Gemini says it again."}'::jsonb, 'read-v2', array['other'], false
  ),
  false,
  'another model''s analysis does not replace the primary analysis'
);
select is(
  (select brief ->> 'tldr' || ' / ' || prompt_version from public.paper_analyses
   where paper_id = '70000000-0000-0000-0000-000000000001' and model = 'gemini-2.5-flash'),
  'Gemini says it again. / read-v2',
  'a model''s earlier analysis is replaced by its new one'
);
select is(
  (select count(*)::int from public.paper_analyses where paper_id = '70000000-0000-0000-0000-000000000001'),
  2,
  'there is still one analysis per model'
);
select is(
  (select brief ->> 'tldr' || ' / ' || processing_model || ' / ' || relevance_label || ' / ' || array_to_string(tags, ',') || ' / ' || processing_status
   from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  'Claude says. / claude-opus-5-5 / skim / dense retrieval,matryoshka / completed',
  'the paper keeps its primary analysis, relevance and tags, and is marked as done'
);

-- The primary model again: it replaces itself without being asked to.
select is(
  public.store_paper_analysis(
    '70000000-0000-0000-0000-000000000001', 'claude-opus-5-5',
    '{"tldr": "Claude says it again."}'::jsonb, 'read-v2', null, false
  ),
  true,
  'the model behind the primary analysis replaces it'
);
select is(
  (select array_length(tags, 1) from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  null,
  'missing tags are stored as an empty list'
);

select throws_ok(
  $$select public.store_paper_analysis('70000000-0000-0000-0000-00000000dead', 'claude-opus-5-5', '{}'::jsonb, 'read-v1', null, true)$$,
  'P0002', null,
  'an analysis for a paper that does not exist is rejected'
);

insert into public.paper_processing_jobs (id, paper_id, arxiv_id, status, kind, model)
values (
  '80000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000001',
  '2612.20001', 'completed', 'analyze', 'gemini-2.5-flash'
);
select is(
  (select kind || ' / ' || model from public.paper_processing_jobs where id = '80000000-0000-0000-0000-000000000001'),
  'analyze / gemini-2.5-flash',
  'a job can ask for another analysis by a chosen model'
);

-- A brief written straight onto a paper, as before analyses were kept per
-- model, is not lost when another model takes over as primary.
insert into public.papers (id, arxiv_id, url, processing_status, processing_model, brief, brief_prompt_version)
values ('70000000-0000-0000-0000-000000000003', '2612.20003', 'https://arxiv.org/pdf/2612.20003',
        'completed', 'gemini-2.5-flash', '{"tldr": "Written directly."}'::jsonb, 'read-v1');
select is(
  public.store_paper_analysis(
    '70000000-0000-0000-0000-000000000003', 'claude-opus-5-5',
    '{"tldr": "Claude takes over."}'::jsonb, 'read-v1', null, true
  ),
  true,
  'the default model takes over a paper whose brief was written directly'
);
select is(
  (select string_agg(model || ': ' || (brief ->> 'tldr'), ' | ' order by model)
   from public.paper_analyses where paper_id = '70000000-0000-0000-0000-000000000003'),
  'claude-opus-5-5: Claude takes over. | gemini-2.5-flash: Written directly.',
  'the directly written brief is kept as its model''s analysis'
);

-- Two jobs whose worker died on the last attempt: one for the paper above,
-- which has been read before, and one for a paper that never was.
insert into public.papers (id, arxiv_id, url, processing_status)
values ('70000000-0000-0000-0000-000000000002', '2612.20002', 'https://arxiv.org/pdf/2612.20002', 'processing');
update public.papers set processing_status = 'processing' where id = '70000000-0000-0000-0000-000000000001';
insert into public.paper_processing_jobs (id, paper_id, arxiv_id, status, kind, model, attempts, max_attempts, locked_at, claim_token)
values
  ('80000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000001', '2612.20001',
   'processing', 'analyze', 'gemini-2.5-flash', 2, 2, now() - interval '1 hour', gen_random_uuid()),
  ('80000000-0000-0000-0000-000000000003', '70000000-0000-0000-0000-000000000002', '2612.20002',
   'processing', 'process', null, 4, 4, now() - interval '1 hour', gen_random_uuid());

select count(*) from public.claim_next_paper_processing_job(now() - interval '7 minutes');

select is(
  (select processing_status || ' / ' || processing_error from public.papers where id = '70000000-0000-0000-0000-000000000001'),
  'completed / Processing lease expired after the final attempt.',
  'a paper that was read before stays readable when another read of it dies'
);
select is(
  (select processing_status from public.papers where id = '70000000-0000-0000-0000-000000000002'),
  'failed',
  'a paper that was never read is marked as failed when its read dies'
);

delete from public.papers where id = '70000000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.paper_analyses where paper_id = '70000000-0000-0000-0000-000000000001'),
  0,
  'deleting a paper deletes its analyses'
);

select * from finish();
rollback;
