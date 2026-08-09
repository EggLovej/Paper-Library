begin;

create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set local search_path = public, extensions;

select plan(27);

insert into public.papers (
  id,
  arxiv_id,
  url,
  title,
  authors,
  abstract,
  rating,
  processing_status,
  processing_model,
  created_at,
  updated_at
)
select
  (lpad(series::text, 8, '0') || '-0000-4000-8000-000000000000')::uuid,
  '2608.' || lpad(series::text, 5, '0'),
  'https://arxiv.org/pdf/2608.' || lpad(series::text, 5, '0'),
  case
    when series = 1100 then 'Special pagination needle'
    else 'Pagination paper ' || series
  end,
  array['Author ' || (series % 25), 'Shared Author'],
  'Abstract for pagination paper ' || series,
  case
    when series % 4 = 0 then 'interested'
    when series % 4 = 1 then 'maybe'
    when series % 4 = 2 then 'not_interested'
    else null
  end,
  case when series % 7 = 0 then 'failed' else 'completed' end,
  'test-model-' || (series % 5),
  '2026-01-01 00:00:00+00'::timestamptz + (series || ' seconds')::interval,
  '2026-01-01 00:00:00+00'::timestamptz + (series || ' seconds')::interval
from generate_series(1, 1205) as series;

-- Keep these older than the functional fixtures so page expectations remain
-- readable while the planner has enough rows to make index selection real.
insert into public.papers (
  id,
  arxiv_id,
  url,
  title,
  authors,
  processing_status,
  created_at,
  updated_at
)
select
  ('70000000-0000-4000-8000-' || lpad(series::text, 12, '0'))::uuid,
  '2501.' || lpad(series::text, 5, '0'),
  'https://arxiv.org/pdf/2501.' || lpad(series::text, 5, '0'),
  'Older filler paper ' || series,
  array['Filler Author ' || series],
  'completed',
  '2025-01-01 00:00:00+00'::timestamptz + (series || ' seconds')::interval,
  '2025-01-01 00:00:00+00'::timestamptz + (series || ' seconds')::interval
from generate_series(1, 5000) as series;

insert into public.paper_processing_jobs (
  id,
  paper_id,
  arxiv_id,
  status,
  attempts,
  max_attempts,
  run_after,
  completed_at,
  created_at,
  updated_at
)
select
  (
    '30000000-0000-4000-8000-' ||
    lpad((papers.series * 10 + jobs.attempt)::text, 12, '0')
  )::uuid,
  (lpad(papers.series::text, 8, '0') || '-0000-4000-8000-000000000000')::uuid,
  '2608.' || lpad(papers.series::text, 5, '0'),
  case when jobs.attempt = 8 then 'completed' else 'failed' end,
  jobs.attempt,
  8,
  '2026-01-01 00:00:00+00'::timestamptz,
  '2026-01-01 00:00:00+00'::timestamptz +
    (papers.series + jobs.attempt || ' seconds')::interval,
  '2026-01-01 00:00:00+00'::timestamptz +
    (papers.series + jobs.attempt || ' seconds')::interval,
  '2026-01-01 00:00:00+00'::timestamptz +
    (papers.series + jobs.attempt || ' seconds')::interval
from generate_series(1, 1205) as papers(series)
cross join generate_series(1, 8) as jobs(attempt);

insert into public.saved_project_ideas (
  id,
  paper_id,
  idea_text,
  created_at,
  updated_at
)
select
  ('40000000-0000-4000-8000-' || lpad(series::text, 12, '0'))::uuid,
  (lpad(series::text, 8, '0') || '-0000-4000-8000-000000000000')::uuid,
  case
    when series = 1080 then 'Special project needle'
    else 'Project idea ' || series
  end,
  '2026-02-01 00:00:00+00'::timestamptz + (series || ' seconds')::interval,
  '2026-02-01 00:00:00+00'::timestamptz + (series || ' seconds')::interval
from generate_series(1, 1105) as series;

analyze public.papers;
analyze public.paper_processing_jobs;
analyze public.saved_project_ideas;

create temporary table first_paper_page as
select * from public.list_papers_page(p_page_size => 50);

select is(
  (select count(*)::integer from first_paper_page),
  50,
  'a paper page is bounded by its requested size'
);
select is(
  (select max(arxiv_id) from first_paper_page),
  '2608.01205',
  'the first page starts with the newest paper'
);
select is(
  (select min(arxiv_id) from first_paper_page),
  '2608.01156',
  'the first page has deterministic descending order'
);
select ok(
  not exists (
    select 1
    from first_paper_page
    where latest_job_attempts <> 8
       or latest_job_status <> 'completed'
  ),
  'SQL selects only the latest job for every returned paper'
);

create temporary table second_paper_page as
select *
from public.list_papers_page(
  p_page_size => 50,
  p_before_created_at => (select min(created_at) from first_paper_page),
  p_before_id => (
    select id
    from first_paper_page
    order by created_at asc, id asc
    limit 1
  )
);

select is(
  (select count(*)::integer from second_paper_page),
  50,
  'the second paper page is also bounded'
);
select is(
  (
    select count(*)::integer
    from first_paper_page as first_page
    join second_paper_page as second_page using (id)
  ),
  0,
  'adjacent keyset pages do not overlap'
);
select is(
  (select max(arxiv_id) from second_paper_page),
  '2608.01155',
  'the cursor resumes immediately after the previous page'
);

select is(
  (
    select count(*)::integer
    from public.list_papers_page(
      p_page_size => 100,
      p_before_created_at => '2026-01-01 00:03:26+00'::timestamptz,
      p_before_id => '00000206-0000-4000-8000-000000000000'::uuid
    )
  ),
  100,
  'cursor pagination continues beyond the default API row limit'
);
select is(
  (
    select arxiv_id
    from public.list_papers_page(
      p_page_size => 10,
      p_search => 'special pagination needle'
    )
  ),
  '2608.01100',
  'search is applied before pagination'
);
select is(
  (
    select count(*)::integer
    from public.list_papers_page(
      p_page_size => 100,
      p_author => 'Author 3'
    )
  ),
  49,
  'author filtering includes matches across the full library'
);
select ok(
  not exists (
    select 1
    from public.list_papers_page(
      p_page_size => 100,
      p_view => 'inbox',
      p_rating => 'unrated'
    )
    where rating is not null
       or processing_status not in ('completed', 'failed')
  ),
  'view and verdict filters compose before pagination'
);
select ok(
  not exists (
    select 1
    from public.list_papers_page(
      p_page_size => 100,
      p_model => 'test-model-4'
    )
    where processing_model <> 'test-model-4'
  ),
  'model filtering is applied by SQL'
);

insert into public.papers (
  id, arxiv_id, url, title, processing_status, created_at
) values
  (
    '80000000-0000-4000-8000-000000000001',
    '2401.90001',
    'https://arxiv.org/pdf/2401.90001',
    'Tie cursor paper',
    'completed',
    '2024-01-01 00:00:00+00'
  ),
  (
    '80000000-0000-4000-8000-000000000002',
    '2401.90002',
    'https://arxiv.org/pdf/2401.90002',
    'Tie cursor paper',
    'completed',
    '2024-01-01 00:00:00+00'
  );

select is(
  (
    select id
    from public.list_papers_page(
      p_page_size => 1,
      p_search => 'tie cursor paper'
    )
  ),
  '80000000-0000-4000-8000-000000000002'::uuid,
  'the UUID tie-breaker orders equal timestamps deterministically'
);
select is(
  (
    select id
    from public.list_papers_page(
      p_page_size => 1,
      p_before_created_at => '2024-01-01 00:00:00+00',
      p_before_id => '80000000-0000-4000-8000-000000000002',
      p_search => 'tie cursor paper'
    )
  ),
  '80000000-0000-4000-8000-000000000001'::uuid,
  'the cursor cannot skip a row that shares its timestamp'
);

select is(
  (select count(*)::integer from public.list_saved_projects_page(p_page_size => 50)),
  50,
  'a saved-project page is bounded by its requested size'
);
select is(
  (
    select idea_text
    from public.list_saved_projects_page(
      p_page_size => 10,
      p_search => 'special project needle'
    )
  ),
  'Special project needle',
  'saved-project search is applied before pagination'
);
select is(
  (
    select count(*)::integer
    from public.list_saved_projects_page(
      p_page_size => 100,
      p_before_created_at => '2026-02-01 00:01:46+00'::timestamptz,
      p_before_id => '40000000-0000-4000-8000-000000000106'::uuid
    )
  ),
  100,
  'saved-project cursors continue beyond the API row limit'
);

select is(
  (
    select search_text
    from public.papers
    where arxiv_id = '2608.01100'
  ),
  lower('2608.01100 Special pagination needle Author 0 Shared Author Abstract for pagination paper 1100'),
  'the search document is populated on insert'
);
update public.papers
set title = 'Updated searchable title'
where arxiv_id = '2608.01100';
select ok(
  (
    select search_text like '%updated searchable title%'
    from public.papers
    where arxiv_id = '2608.01100'
  ),
  'the search document stays synchronized on update'
);

create function pg_temp.explain_json(query_text text)
returns text
language plpgsql
as $$
declare
  plan json;
begin
  execute 'explain (format json, costs off) ' || query_text into plan;
  return plan::text;
end;
$$;

select ok(
  pg_temp.explain_json(
    'select * from public.paper_library_entries order by created_at desc, id desc limit 51'
  ) like '%papers_created_id_idx%',
  'the paper page uses the keyset ordering index'
);
select ok(
  pg_temp.explain_json(
    'select * from public.paper_library_entries order by created_at desc, id desc limit 51'
  ) like '%paper_processing_jobs_paper_created_id_idx%',
  'the latest-job lateral lookup uses its covering order index'
);
set local enable_seqscan = off;
select ok(
  pg_temp.explain_json(
    $$select id from public.papers where search_text like '%special pagination needle%' limit 51$$
  ) like '%papers_search_text_trgm_idx%',
  'paper search uses the trigram index'
);
set local enable_seqscan = on;
select ok(
  pg_temp.explain_json(
    'select * from public.saved_project_library_entries order by created_at desc, id desc limit 51'
  ) like '%saved_project_ideas_created_id_idx%',
  'saved-project pages use the keyset ordering index'
);

select ok(
  not has_table_privilege('anon', 'public.paper_library_entries', 'select'),
  'anonymous clients cannot select the internal paper view'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.list_papers_page(integer,timestamptz,uuid,text,text,text,text,text)',
    'execute'
  ),
  'authenticated clients cannot call the internal paper page function'
);

select extensions.dblink_connect(
  'pagination_setup',
  format(
    'host=%s dbname=%I port=%s user=postgres password=postgres',
    inet_server_addr(),
    current_database(),
    inet_server_port()
  )
);
select extensions.dblink_exec(
  'pagination_setup',
  $query$
    insert into public.papers (
      id, arxiv_id, url, processing_status, created_at
    ) values (
      '50000000-0000-4000-8000-000000000001',
      '2608.90001',
      'https://arxiv.org/pdf/2608.90001',
      'completed',
      '2026-03-01 00:00:00+00'
    );
    insert into public.paper_processing_jobs (
      id, paper_id, arxiv_id, status, attempts, created_at
    ) values (
      '60000000-0000-4000-8000-000000000001',
      '50000000-0000-4000-8000-000000000001',
      '2608.90001',
      'completed',
      1,
      '2026-03-01 00:00:01+00'
    )
  $query$
);
select extensions.dblink_disconnect('pagination_setup');

select extensions.dblink_connect(
  'pagination_writer',
  format(
    'host=%s dbname=%I port=%s user=postgres password=postgres',
    inet_server_addr(),
    current_database(),
    inet_server_port()
  )
);
select extensions.dblink_exec('pagination_writer', 'begin');
select extensions.dblink_exec(
  'pagination_writer',
  $query$
    insert into public.paper_processing_jobs (
      id, paper_id, arxiv_id, status, attempts, created_at
    ) values (
      '60000000-0000-4000-8000-000000000002',
      '50000000-0000-4000-8000-000000000001',
      '2608.90001',
      'completed',
      2,
      '2026-03-01 00:00:02+00'
    )
  $query$
);
select is(
  (
    select latest_job_id
    from public.paper_library_entries
    where id = '50000000-0000-4000-8000-000000000001'
  ),
  '60000000-0000-4000-8000-000000000001'::uuid,
  'an uncommitted concurrent job is not exposed as latest'
);
select extensions.dblink_exec('pagination_writer', 'commit');
select is(
  (
    select latest_job_id
    from public.paper_library_entries
    where id = '50000000-0000-4000-8000-000000000001'
  ),
  '60000000-0000-4000-8000-000000000002'::uuid,
  'the next statement sees the newly committed latest job'
);
select extensions.dblink_disconnect('pagination_writer');

select extensions.dblink_connect(
  'pagination_cleanup',
  format(
    'host=%s dbname=%I port=%s user=postgres password=postgres',
    inet_server_addr(),
    current_database(),
    inet_server_port()
  )
);
select extensions.dblink_exec(
  'pagination_cleanup',
  $query$
    delete from public.papers where arxiv_id = '2608.90001'
  $query$
);
select extensions.dblink_disconnect('pagination_cleanup');

select * from finish();
rollback;
