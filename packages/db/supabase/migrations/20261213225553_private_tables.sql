-- Stage 1 — private schema (ADR-0001, ADR-0009, ADR-0010, ADR-0016).
-- Not exposed through the Data API. Only carelink_worker (and postgres-owned
-- security definer functions) can touch it.

create table private.carepartner_accounts (
  id                   uuid primary key default gen_random_uuid(),
  label                text not null unique check (label ~ '^[a-z0-9-]{2,32}$'),
  country              text not null default 'CL' check (country ~ '^[A-Z]{2}$'),
  role                 text check (role ~ '^[A-Z_]{1,64}$'),
  status               text not null default 'active' check (status in ('active', 'needs_relogin', 'disabled')),
  locked_until         timestamptz,
  lock_token           uuid,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  last_error_code      text check (last_error_code ~ '^[a-z0-9_]{1,64}$'),
  last_alerted_at      timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
comment on table private.carepartner_accounts is 'Service Care Partner accounts (pool, ADR-0001). label is a non-identifying alias such as cp-01.';
create trigger carepartner_accounts_touch before update on private.carepartner_accounts
  for each row execute function app.touch_updated_at();

create table private.source_credentials (
  id                     uuid primary key default gen_random_uuid(),
  kind                   text not null check (kind in ('carepartner_pool', 'user_token')),
  carepartner_account_id uuid unique references private.carepartner_accounts (id) on delete cascade,
  ciphertext             bytea not null,
  nonce                  bytea not null check (octet_length(nonce) = 12),
  wrapped_dek            bytea not null,
  kek_version            integer not null check (kek_version > 0),
  version                bigint not null default 1 check (version > 0),
  status                 text not null default 'active' check (status in ('active', 'needs_relogin', 'revoked')),
  refreshed_at           timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint source_credentials_pool_has_account
    check (kind <> 'carepartner_pool' or carepartner_account_id is not null)
);
comment on table private.source_credentials is 'Envelope-encrypted CareLink tokens (ADR-0010). version = compare-and-swap counter for the rotating refresh token.';
create trigger source_credentials_touch before update on private.source_credentials
  for each row execute function app.touch_updated_at();

create table private.user_source_links (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  credential_id    uuid not null references private.source_credentials (id) on delete restrict,
  patient_username text not null check (char_length(patient_username) between 1 and 200),
  status           text not null default 'active' check (status in ('active', 'revoked', 'paused')),
  linked_at        timestamptz not null default now()
);
comment on column private.user_source_links.patient_username is 'CareLink patientId used in /display/message. Identifier: never logged, never returned by tools.';

create table private.pending_unfollows (
  id               bigint generated always as identity primary key,
  credential_id    uuid references private.source_credentials (id) on delete set null,
  patient_username text not null,
  requested_at     timestamptz not null default now(),
  done_at          timestamptz
);
comment on table private.pending_unfollows is 'Manual admin task after an account deletion: stop following this patient in CareLink (read-only product, ADR-0013).';

create table private.sync_runs (
  id                     bigint generated always as identity primary key,
  carepartner_account_id uuid references private.carepartner_accounts (id) on delete set null,
  user_id                uuid references auth.users (id) on delete set null,
  started_at             timestamptz not null default now(),
  finished_at            timestamptz,
  outcome                text not null check (outcome in (
                           'ok', 'skipped_locked', 'refresh_refused', 'transient_error',
                           'auth_error', 'data_error', 'error')),
  error_code             text check (error_code ~ '^[a-z0-9_]{1,64}$'),
  token_refreshed        boolean not null default false,
  readings_upserted      integer not null default 0,
  events_upserted        integer not null default 0,
  skipped_count          integer not null default 0,
  clock_offset_mismatch  boolean not null default false,
  duration_ms            integer
);
comment on table private.sync_runs is 'Operational log of syncs. No clinical values. Retention 30 days (ADR-0009).';
create index sync_runs_started_idx on private.sync_runs (started_at desc);

-- Grants (ADR-0016): no DELETE for the worker.
revoke all on all tables in schema private from public, anon, authenticated, carelink_worker;
grant select, insert, update on
  private.carepartner_accounts, private.source_credentials, private.user_source_links
to carelink_worker;
grant select, insert on private.sync_runs to carelink_worker;
grant update (finished_at, outcome, error_code, token_refreshed, readings_upserted, events_upserted,
              skipped_count, clock_offset_mismatch, duration_ms)
  on private.sync_runs to carelink_worker;

-- RLS on private too (the project's ensure_rls trigger would enable it anyway).
alter table private.carepartner_accounts enable row level security;
alter table private.source_credentials   enable row level security;
alter table private.user_source_links    enable row level security;
alter table private.pending_unfollows    enable row level security;
alter table private.sync_runs            enable row level security;

do $$
declare t text;
begin
  foreach t in array array['carepartner_accounts', 'source_credentials', 'user_source_links', 'sync_runs'] loop
    execute format('create policy %I on private.%I for select to carelink_worker using (true)', t || '_worker_select', t);
    execute format('create policy %I on private.%I for insert to carelink_worker with check (true)', t || '_worker_insert', t);
    execute format('create policy %I on private.%I for update to carelink_worker using (true) with check (true)', t || '_worker_update', t);
  end loop;
end
$$;
