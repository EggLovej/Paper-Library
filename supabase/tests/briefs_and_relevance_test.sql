begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(20);

-- What a visitor may see is exactly this list. A column added to papers
-- later stays private until it is added to the view on purpose.
select columns_are(
  'public', 'papers_public',
  array[
    'id', 'arxiv_id', 'url', 'title', 'authors', 'abstract', 'brief', 'tags',
    'summary_overview', 'summary_overview_easy', 'summary_overview_caveman',
    'summary_contributions', 'summary_contributions_easy', 'summary_contributions_caveman',
    'summary_prior_work_delta', 'summary_prior_work_delta_easy', 'summary_prior_work_delta_caveman',
    'summary_project_ideas', 'processing_status', 'processing_model', 'created_at'
  ],
  'the public view shows the brief and nothing about relevance or verdicts'
);
select ok(
  (select reloptions @> array['security_invoker=true'] from pg_class where oid = 'public.papers_public'::regclass),
  'the public view runs with the rights of whoever reads it'
);
select table_privs_are('public', 'papers_public', 'anon', array[]::text[], 'anon cannot read the public view directly');
select table_privs_are('public', 'papers_public', 'authenticated', array[]::text[], 'authenticated cannot read the public view directly');
select table_privs_are('public', 'papers_public', 'service_role', array['SELECT'], 'the server may only read the public view');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.app_settings'::regclass),
  'settings are protected by row level security'
);
select table_privs_are('public', 'app_settings', 'anon', array[]::text[], 'anon has no access to settings');
select table_privs_are('public', 'app_settings', 'authenticated', array[]::text[], 'authenticated has no access to settings');
select ok(
  has_table_privilege('service_role', 'public.app_settings', 'select, insert, update, delete'),
  'the server reads and writes settings'
);

insert into public.papers (id, arxiv_id, url, processing_status)
values ('50000000-0000-0000-0000-000000000001', '2612.10001', 'https://arxiv.org/pdf/2612.10001', 'pending');

select is(
  (select tags from public.papers where id = '50000000-0000-0000-0000-000000000001'),
  '{}'::text[],
  'a new paper starts without tags'
);

update public.papers
set
  brief = '{"tldr": "A result."}'::jsonb,
  relevance = '{"reason": "On your topic."}'::jsonb,
  relevance_label = 'read',
  relevance_score = 4,
  relevance_profile_version = 1
where id = '50000000-0000-0000-0000-000000000001';

select is(
  (select brief ->> 'tldr' from public.papers_public where arxiv_id = '2612.10001'),
  'A result.',
  'the brief is readable through the public view'
);
select lives_ok(
  $$update public.papers set processing_status = 'refused' where id = '50000000-0000-0000-0000-000000000001'$$,
  'a paper the model declined to read can be marked as refused'
);
select throws_ok(
  $$update public.papers set relevance_label = 'maybe' where id = '50000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'a relevance label outside read, skim and skip is rejected'
);
select throws_ok(
  $$update public.papers set relevance_score = 6 where id = '50000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'a relevance score above 5 is rejected'
);
select throws_ok(
  $$update public.papers set relevance_score = 0 where id = '50000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'a relevance score below 1 is rejected'
);

insert into public.paper_processing_jobs (id, paper_id, arxiv_id, status)
values (
  '60000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000001',
  '2612.10001', 'completed'
);

select is(
  (select kind from public.paper_processing_jobs where id = '60000000-0000-0000-0000-000000000001'),
  'process',
  'a job handles the whole paper unless it says otherwise'
);
select lives_ok(
  $$update public.paper_processing_jobs set kind = 'rescore' where id = '60000000-0000-0000-0000-000000000001'$$,
  'a job can be limited to judging the paper again'
);
select throws_ok(
  $$update public.paper_processing_jobs set kind = 'reread' where id = '60000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'an unknown kind of job is rejected'
);

select lives_ok(
  $$insert into public.paper_generation_runs
      (paper_id, arxiv_id, model, prompt_version, prompt_text, status, step, stop_reason, input_tokens, output_tokens)
    values
      ('50000000-0000-0000-0000-000000000001', '2612.10001', 'claude-opus-5-5', 'read-v1', 'prompt', 'refused', 'read', 'refusal', 1200, 40)$$,
  'a refused model call is recorded with its token counts'
);
select throws_ok(
  $$insert into public.paper_generation_runs
      (paper_id, arxiv_id, model, prompt_version, prompt_text, status)
    values
      ('50000000-0000-0000-0000-000000000001', '2612.10001', 'claude-opus-5-5', 'read-v1', 'prompt', 'skipped')$$,
  '23514', null,
  'an unknown outcome of a model call is rejected'
);

select * from finish();
rollback;
