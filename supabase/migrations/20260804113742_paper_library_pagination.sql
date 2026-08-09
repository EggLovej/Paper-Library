create extension if not exists pg_trgm with schema extensions;

alter table public.papers
  add column if not exists search_text text;

create or replace function public.set_paper_search_text()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.search_text := lower(
    concat_ws(
      ' ',
      new.arxiv_id,
      new.title,
      array_to_string(new.authors, ' '),
      new.abstract,
      new.summary_overview,
      new.summary_overview_easy,
      new.summary_overview_caveman,
      new.summary_contributions,
      new.summary_contributions_easy,
      new.summary_contributions_caveman,
      new.summary_prior_work_delta,
      new.summary_prior_work_delta_easy,
      new.summary_prior_work_delta_caveman
    )
  );

  return new;
end;
$$;

revoke all on function public.set_paper_search_text() from public, anon, authenticated;
grant execute on function public.set_paper_search_text() to service_role;

drop trigger if exists set_paper_search_text on public.papers;
create trigger set_paper_search_text
before insert or update of
  arxiv_id,
  title,
  authors,
  abstract,
  summary_overview,
  summary_overview_easy,
  summary_overview_caveman,
  summary_contributions,
  summary_contributions_easy,
  summary_contributions_caveman,
  summary_prior_work_delta,
  summary_prior_work_delta_easy,
  summary_prior_work_delta_caveman
on public.papers
for each row
execute function public.set_paper_search_text();

update public.papers
set search_text = lower(
  concat_ws(
    ' ',
    arxiv_id,
    title,
    array_to_string(authors, ' '),
    abstract,
    summary_overview,
    summary_overview_easy,
    summary_overview_caveman,
    summary_contributions,
    summary_contributions_easy,
    summary_contributions_caveman,
    summary_prior_work_delta,
    summary_prior_work_delta_easy,
    summary_prior_work_delta_caveman
  )
)
where search_text is distinct from lower(
  concat_ws(
    ' ',
    arxiv_id,
    title,
    array_to_string(authors, ' '),
    abstract,
    summary_overview,
    summary_overview_easy,
    summary_overview_caveman,
    summary_contributions,
    summary_contributions_easy,
    summary_contributions_caveman,
    summary_prior_work_delta,
    summary_prior_work_delta_easy,
    summary_prior_work_delta_caveman
  )
);

alter table public.papers
  alter column search_text set default '',
  alter column search_text set not null;

create index if not exists papers_created_id_idx
on public.papers (created_at desc, id desc);

create index if not exists papers_status_created_id_idx
on public.papers (processing_status, created_at desc, id desc);

create index if not exists papers_rating_created_id_idx
on public.papers (rating, created_at desc, id desc);

create index if not exists papers_authors_gin_idx
on public.papers using gin (authors);

create index if not exists papers_search_text_trgm_idx
on public.papers using gin (search_text extensions.gin_trgm_ops);

create index if not exists paper_processing_jobs_paper_created_id_idx
on public.paper_processing_jobs (paper_id, created_at desc, id desc);

create index if not exists saved_project_ideas_created_id_idx
on public.saved_project_ideas (created_at desc, id desc);

create index if not exists saved_project_ideas_text_trgm_idx
on public.saved_project_ideas using gin (idea_text extensions.gin_trgm_ops);

create or replace view public.paper_library_entries
with (security_invoker = true)
as
select
  papers.id,
  papers.arxiv_id,
  papers.url,
  papers.title,
  papers.authors,
  papers.abstract,
  papers.summary_overview,
  papers.summary_overview_easy,
  papers.summary_overview_caveman,
  papers.summary_contributions,
  papers.summary_contributions_easy,
  papers.summary_contributions_caveman,
  papers.summary_prior_work_delta,
  papers.summary_prior_work_delta_easy,
  papers.summary_prior_work_delta_caveman,
  papers.summary_project_ideas,
  papers.rating,
  papers.processing_status,
  papers.processing_model,
  papers.created_at,
  papers.updated_at,
  papers.processing_error,
  papers.source,
  papers.source_paper_id,
  papers.source_message_id,
  papers.report_email_sent_at,
  papers.report_email_error,
  papers.search_text,
  latest_job.id as latest_job_id,
  latest_job.status as latest_job_status,
  latest_job.attempts as latest_job_attempts,
  latest_job.max_attempts as latest_job_max_attempts,
  latest_job.run_after as latest_job_run_after,
  latest_job.locked_at as latest_job_locked_at,
  latest_job.completed_at as latest_job_completed_at,
  latest_job.created_at as latest_job_created_at,
  latest_job.updated_at as latest_job_updated_at,
  latest_job.last_error as latest_job_last_error
from public.papers
left join lateral (
  select jobs.*
  from public.paper_processing_jobs as jobs
  where jobs.paper_id = papers.id
  order by jobs.created_at desc, jobs.id desc
  limit 1
) as latest_job on true;

revoke all on table public.paper_library_entries from public, anon, authenticated;
grant select on table public.paper_library_entries to service_role;

create or replace function public.list_papers_page(
  p_page_size integer default 51,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_view text default 'all',
  p_rating text default 'any',
  p_search text default null,
  p_author text default null,
  p_model text default null
)
returns setof public.paper_library_entries
language sql
stable
security invoker
set search_path = ''
as $$
  select entries.*
  from public.paper_library_entries as entries
  where
    (
      p_before_created_at is null
      or p_before_id is null
      or (entries.created_at, entries.id) < (p_before_created_at, p_before_id)
    )
    and (
      p_view = 'all'
      or (p_view = 'inbox' and (
        entries.processing_status = 'failed'
        or (
          entries.processing_status = 'completed'
          and entries.rating is null
        )
      ))
      or (
        p_view = 'active'
        and entries.processing_status in ('pending', 'processing')
      )
      or (p_view = 'failed' and entries.processing_status = 'failed')
      or (p_view = 'reading_stack' and entries.rating = 'read_later')
      or (p_view = 'toss_pile' and entries.rating = 'not_interested')
    )
    and (
      p_rating = 'any'
      or (p_rating = 'unrated' and entries.rating is null)
      or entries.rating = p_rating
    )
    and (
      p_search is null
      or entries.search_text like '%' || lower(trim(p_search)) || '%'
    )
    and (
      p_author is null
      or entries.authors @> array[p_author]
    )
    and (
      p_model is null
      or entries.processing_model = p_model
    )
  order by entries.created_at desc, entries.id desc
  limit greatest(1, least(coalesce(p_page_size, 51), 101));
$$;

revoke all on function public.list_papers_page(
  integer,
  timestamptz,
  uuid,
  text,
  text,
  text,
  text,
  text
) from public, anon, authenticated;
grant execute on function public.list_papers_page(
  integer,
  timestamptz,
  uuid,
  text,
  text,
  text,
  text,
  text
) to service_role;

create or replace view public.saved_project_library_entries
with (security_invoker = true)
as
select
  projects.id,
  projects.paper_id,
  projects.idea_text,
  projects.status,
  projects.notes,
  projects.created_at,
  projects.updated_at,
  papers.id as paper_record_id,
  papers.arxiv_id as paper_arxiv_id,
  papers.url as paper_url,
  papers.title as paper_title,
  papers.authors as paper_authors,
  papers.rating as paper_rating,
  papers.processing_status as paper_processing_status,
  papers.created_at as paper_created_at,
  lower(concat_ws(' ', projects.idea_text, papers.search_text)) as search_text
from public.saved_project_ideas as projects
join public.papers on papers.id = projects.paper_id;

revoke all on table public.saved_project_library_entries from public, anon, authenticated;
grant select on table public.saved_project_library_entries to service_role;

create or replace function public.list_saved_projects_page(
  p_page_size integer default 51,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_search text default null
)
returns setof public.saved_project_library_entries
language sql
stable
security invoker
set search_path = ''
as $$
  select entries.*
  from public.saved_project_library_entries as entries
  where
    (
      p_before_created_at is null
      or p_before_id is null
      or (entries.created_at, entries.id) < (p_before_created_at, p_before_id)
    )
    and (
      p_search is null
      or entries.search_text like '%' || lower(trim(p_search)) || '%'
    )
  order by entries.created_at desc, entries.id desc
  limit greatest(1, least(coalesce(p_page_size, 51), 101));
$$;

revoke all on function public.list_saved_projects_page(
  integer,
  timestamptz,
  uuid,
  text
) from public, anon, authenticated;
grant execute on function public.list_saved_projects_page(
  integer,
  timestamptz,
  uuid,
  text
) to service_role;
