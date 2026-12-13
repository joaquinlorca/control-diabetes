-- Stage 1 — read-only role for the weekly encrypted pg_dump (ADR-0018).
-- No BYPASSRLS: explicit read policies instead, and pg_dump runs with
-- --enable-row-security. New tables must be added here (pgTAP checks it).

grant usage on schema public, private to backup_reader;

do $$
declare r record;
begin
  for r in
    select schemaname, tablename from pg_tables where schemaname in ('public', 'private')
  loop
    execute format('grant select on %I.%I to backup_reader', r.schemaname, r.tablename);
    execute format(
      'create policy %I on %I.%I for select to backup_reader using (true)',
      r.tablename || '_backup_read', r.schemaname, r.tablename);
  end loop;
end
$$;
