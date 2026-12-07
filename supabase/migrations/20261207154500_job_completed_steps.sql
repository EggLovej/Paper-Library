-- A job runs its steps in order (read the paper, then send the report). The
-- names of the steps that have finished are kept on the job, so a retry
-- continues after the last finished step instead of starting over: a failed
-- report never causes a second, paid read of the same paper.
--
-- A new job always starts with an empty list, which is what "reprocess" needs.
alter table public.paper_processing_jobs
  add column if not exists completed_steps text[] not null default '{}';

comment on column public.paper_processing_jobs.completed_steps is
  'Names of the steps this job has finished, in the order they finished.';
