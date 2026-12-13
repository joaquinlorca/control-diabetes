-- Catalog-level guarantees: every public/private table has RLS, policies,
-- and nothing is granted to anon. New tables are caught automatically.
begin;
select plan(7);

select is(
  (select count(*)::int from pg_tables where schemaname in ('public', 'private') and not rowsecurity),
  0, 'every table in public and private has RLS enabled');

select is(
  (select count(*)::int from pg_tables t
    where t.schemaname = 'public'
      and not exists (select 1 from pg_policies p where p.schemaname = t.schemaname and p.tablename = t.tablename)),
  0, 'every public table has at least one policy');

select is(
  (select count(*)::int from information_schema.role_table_grants
    where grantee = 'anon' and table_schema in ('public', 'private')),
  0, 'anon has no table privileges in public or private');

select is(
  (select count(*)::int from information_schema.role_table_grants
    where grantee = 'authenticated' and table_schema = 'private'),
  0, 'authenticated has no privileges in private');

select is(
  (select rolbypassrls from pg_roles where rolname = 'carelink_worker'),
  false, 'carelink_worker does not bypass RLS');

select is(
  (select count(*)::int from pg_tables t
    where t.schemaname in ('public', 'private')
      and not has_table_privilege('backup_reader', format('%I.%I', t.schemaname, t.tablename), 'select')),
  0, 'backup_reader can read every table (weekly backup)');

select is(
  (select count(*)::int from pg_tables t
    where t.schemaname in ('public', 'private')
      and not exists (select 1 from pg_policies p where p.schemaname = t.schemaname
                        and p.tablename = t.tablename and 'backup_reader' = any (p.roles))),
  0, 'backup_reader has a read policy on every table');

select * from finish();
rollback;
