-- Scholar Inbox digest links carry the owner's login token in `sha_key`.
-- Earlier ingests stored the links verbatim in paper_urls. The application now
-- stores them with the token replaced; this rewrites existing rows to the same
-- form (the output of redactSensitiveUrl in lib/redact.ts).
--
-- Only the token is replaced. The rest of each link (paper_id, date) is kept so
-- the activity log still shows which papers a digest contained. Rows without a
-- raw token are not touched, so the statement is safe to run more than once.
update public.gmail_ingested_messages
set paper_urls = array(
  select regexp_replace(
    link,
    '([?&]sha_key=)[^&#[:space:]]*',
    '\1%5BREDACTED%5D',
    'gi'
  )
  from unnest(paper_urls) with ordinality as links(link, position)
  order by position
)
where exists (
  select 1
  from unnest(paper_urls) as link
  where link ~* '[?&]sha_key='
    and link !~* '[?&]sha_key=%5BREDACTED%5D(&|#|$)'
);
