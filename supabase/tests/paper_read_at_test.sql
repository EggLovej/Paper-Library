begin;

select plan(4);

select has_column('public', 'papers', 'read_at', 'a paper can be marked as read');
select col_type_is('public', 'papers', 'read_at', 'timestamp with time zone', 'the mark is a moment');
select col_is_null('public', 'papers', 'read_at', 'a paper starts unread');
select hasnt_column('public', 'papers_public', 'read_at', 'visitors do not see what the owner has read');

select * from finish();

rollback;
