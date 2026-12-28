-- The reading list shows what the owner saved, unread first. A paper is
-- marked as read by hand. The mark is the owner's: the public view names its
-- columns one by one, so visitors do not see it.

alter table public.papers
  add column if not exists read_at timestamptz;

comment on column public.papers.read_at is
  'When the owner marked the paper as read. Null while it is unread.';
