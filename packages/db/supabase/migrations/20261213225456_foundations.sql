-- Stage 1 — foundations: extensions, schemas, helper functions, roles.
-- ADR-0006 (app.current_user_id), ADR-0009 (private schema), ADR-0016 (worker role).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
-- pgcrypto (hmac) and supabase_vault are already installed by Supabase.
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Schemas
-- ---------------------------------------------------------------------------
-- app: helper functions, not exposed through the Data API.
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated;

-- private: credentials and internal operation. Never exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Identity wrapper (ADR-0006 plan B: swap auth.uid() for another provider here)
-- ---------------------------------------------------------------------------
create or replace function app.current_user_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select auth.uid()
$$;
revoke all on function app.current_user_id() from public;
grant execute on function app.current_user_id() to authenticated;

-- ---------------------------------------------------------------------------
-- Roles (ADR-0016, ADR-0018). Passwords are NOT set here: the admin sets them
-- with ALTER ROLE ... PASSWORD in the SQL editor. Without a password, the
-- roles cannot log in.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'carelink_worker') then
    create role carelink_worker login noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'backup_reader') then
    create role backup_reader login noinherit nobypassrls;
  end if;
end
$$;

comment on role carelink_worker is 'apps/worker (Vercel project "worker"): sync writes and private credentials. ADR-0016.';
comment on role backup_reader is 'Weekly encrypted pg_dump (GitHub Action). Read-only. ADR-0018.';

grant usage on schema public to carelink_worker;
grant usage on schema private to carelink_worker;

-- Shared trigger to keep updated_at current.
create or replace function app.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;
revoke all on function app.touch_updated_at() from public;
