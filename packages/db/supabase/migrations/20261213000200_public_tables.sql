-- Stage 1 — public tables (ADR-0009, ADR-0013, ADR-0014, ADR-0015).
-- Every table: RLS on, explicit grants (no reliance on default privileges),
-- policies by user_id = app.current_user_id(). Worker access is explicit
-- (policies TO carelink_worker), see ADR-0016.

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  timezone    text not null default 'America/Santiago',
  target_low  smallint not null default 70  check (target_low between 40 and 400),
  target_high smallint not null default 180 check (target_high between 40 and 400),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint profiles_target_order check (target_low < target_high),
  constraint profiles_timezone_format check (timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$')
);
comment on table public.profiles is 'Per-user settings. Days are computed in this timezone.';
create trigger profiles_touch before update on public.profiles
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- consent (versioned, append-only)
-- ---------------------------------------------------------------------------
create table public.consent_versions (
  version      text primary key check (version ~ '^[0-9]{4}-[0-9]{2}-v[0-9]+$'),
  published_at timestamptz not null default now(),
  summary      text not null
);
comment on table public.consent_versions is 'Catalog of published consent texts. The text itself lives in apps/mcp.';

insert into public.consent_versions (version, summary) values
  ('2026-12-v1', 'Tratamiento de datos de salud de CareLink para análisis personal (Ley 21.719). Solo lectura sobre la bomba; no recomienda dosis; no es un sistema de alertas.');

create table public.consent_records (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  version     text not null references public.consent_versions (version),
  accepted_at timestamptz not null default now()
);
create index consent_records_user_idx on public.consent_records (user_id, accepted_at desc);

-- ---------------------------------------------------------------------------
-- CareLink data (written only by the worker)
-- ---------------------------------------------------------------------------
create table public.glucose_readings (
  user_id      uuid not null references auth.users (id) on delete cascade,
  ts           timestamptz not null,
  mg_dl        smallint not null check (mg_dl between 40 and 400),
  sensor_state text check (sensor_state ~ '^[A-Z0-9_]{1,64}$'),
  primary key (user_id, ts)
);

create table public.insulin_events (
  user_id          uuid not null references auth.users (id) on delete cascade,
  ts               timestamptz not null,
  kind             text not null check (kind in ('auto_basal', 'auto_correction', 'manual_bolus')),
  units            numeric(6, 3) not null check (units >= 0 and units <= 100),
  programmed_units numeric(6, 3) check (programmed_units >= 0 and programmed_units <= 100),
  activation_type  text check (activation_type ~ '^[A-Z0-9_]{1,64}$'),
  completed        boolean,
  primary key (user_id, ts, kind)
);

create table public.meal_markers (
  user_id uuid not null references auth.users (id) on delete cascade,
  ts      timestamptz not null,
  carbs_g smallint not null check (carbs_g between 0 and 1000),
  primary key (user_id, ts)
);

create table public.device_events (
  user_id   uuid not null references auth.users (id) on delete cascade,
  ts        timestamptz not null,
  kind      text not null check (kind in ('low_glucose_suspend', 'auto_mode_status', 'calibration')),
  suspended boolean,
  primary key (user_id, ts, kind)
);

create table public.pump_status_snapshots (
  user_id                uuid not null references auth.users (id) on delete cascade,
  captured_at            timestamptz not null,
  device_data_at         timestamptz,
  last_sg_mg_dl          smallint check (last_sg_mg_dl between 40 and 400),
  last_sg_at             timestamptz,
  last_sg_trend          text check (last_sg_trend ~ '^[A-Z0-9_]{1,64}$'),
  active_insulin_units   numeric(6, 3) check (active_insulin_units >= 0 and active_insulin_units <= 100),
  shield_state           text check (shield_state ~ '^[A-Z0-9_]{1,64}$'),
  readiness_state        text check (readiness_state ~ '^[A-Z0-9_]{1,64}$'),
  sensor_state           text check (sensor_state ~ '^[A-Z0-9_]{1,64}$'),
  sensor_remaining_min   integer check (sensor_remaining_min >= 0),
  reservoir_units        numeric(6, 1) check (reservoir_units >= 0),
  reservoir_pct          smallint check (reservoir_pct between 0 and 100),
  pump_battery_pct       smallint check (pump_battery_pct between 0 and 100),
  pump_suspended         boolean,
  pump_comm_ok           boolean,
  conduit_battery_pct    smallint check (conduit_battery_pct between 0 and 100),
  conduit_in_range       boolean,
  primary key (user_id, captured_at)
);
comment on table public.pump_status_snapshots is 'Pump/sensor state at each sync. Read-only view of the pump; never written back.';

create table public.carelink_metric_snapshots (
  user_id           uuid not null references auth.users (id) on delete cascade,
  captured_at       timestamptz not null,
  time_in_range_pct numeric(5, 2) check (time_in_range_pct between 0 and 100),
  average_sg        smallint check (average_sg between 0 and 600),
  below_pct         numeric(5, 2) check (below_pct between 0 and 100),
  above_pct         numeric(5, 2) check (above_pct between 0 and 100),
  source            text not null default 'carelink' check (source = 'carelink'),
  primary key (user_id, captured_at)
);
comment on table public.carelink_metric_snapshots is 'CareLink''s own ~24 h metrics at each sync (ADR-0015). Window boundaries not verified.';

create table public.daily_summaries (
  user_id           uuid not null references auth.users (id) on delete cascade,
  day               date not null,
  timezone          text not null,
  coverage_pct      numeric(5, 2) check (coverage_pct between 0 and 100),
  metrics           jsonb not null,
  analytics_version text not null,
  computed_at       timestamptz not null default now(),
  primary key (user_id, day)
);
comment on table public.daily_summaries is 'Compacted per-day metrics, computed by packages/analytics (Stage 2). Kept while the account exists.';

-- ---------------------------------------------------------------------------
-- Annotations (ADR-0013): the only user-writable clinical context
-- ---------------------------------------------------------------------------
create table public.context_tags (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default app.current_user_id() references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('exercise', 'illness', 'stress', 'alcohol', 'sleep', 'travel', 'other')),
  start_at   timestamptz not null,
  end_at     timestamptz,
  note       text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  constraint context_tags_order check (end_at is null or end_at >= start_at)
);
create index context_tags_user_idx on public.context_tags (user_id, start_at desc);

create table public.meal_annotations (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default app.current_user_id() references auth.users (id) on delete cascade,
  ts               timestamptz not null,
  description      text not null check (char_length(description) between 1 and 500),
  carbs_estimate_g smallint check (carbs_estimate_g between 0 and 1000),
  source           text not null check (source in ('user', 'claude_vision')),
  created_at       timestamptz not null default now()
);
comment on column public.meal_annotations.carbs_estimate_g is 'Informative estimate only. Never a bolus suggestion (CLAUDE.md principle 9).';
create index meal_annotations_user_idx on public.meal_annotations (user_id, ts desc);

-- ---------------------------------------------------------------------------
-- insight_log (ADR-0014)
-- ---------------------------------------------------------------------------
create table public.insight_log (
  user_id       uuid not null default app.current_user_id() references auth.users (id) on delete cascade,
  insight_key   text not null check (char_length(insight_key) between 1 and 200),
  first_seen_at timestamptz not null default now(),
  delivered_at  timestamptz,
  primary key (user_id, insight_key)
);

-- ---------------------------------------------------------------------------
-- sync_state (user-visible freshness; no clinical data)
-- ---------------------------------------------------------------------------
create table public.sync_state (
  user_id         uuid primary key references auth.users (id) on delete cascade,
  status          text not null default 'pending'
                  check (status in ('pending', 'ok', 'error', 'needs_relogin', 'revoked', 'paused')),
  last_seen_at    timestamptz,
  last_attempt_at timestamptz,
  last_synced_at  timestamptz,
  updated_at      timestamptz not null default now()
);
comment on column public.sync_state.last_seen_at is 'Last MCP call by this user (ADR-0004). Updated by apps/mcp in Stage 2.';
create trigger sync_state_touch before update on public.sync_state
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Grants: start from nothing, then add exactly what is needed.
-- ---------------------------------------------------------------------------
revoke all on
  public.profiles, public.consent_versions, public.consent_records,
  public.glucose_readings, public.insulin_events, public.meal_markers, public.device_events,
  public.pump_status_snapshots, public.carelink_metric_snapshots, public.daily_summaries,
  public.context_tags, public.meal_annotations, public.insight_log, public.sync_state
from public, anon, authenticated, carelink_worker;

-- authenticated (end user, via JWT): read own data
grant select on
  public.profiles, public.consent_versions, public.consent_records,
  public.glucose_readings, public.insulin_events, public.meal_markers, public.device_events,
  public.pump_status_snapshots, public.carelink_metric_snapshots, public.daily_summaries,
  public.context_tags, public.meal_annotations, public.insight_log, public.sync_state
to authenticated;
grant update (timezone, target_low, target_high) on public.profiles to authenticated;
grant insert, update, delete on public.context_tags, public.meal_annotations to authenticated;
grant insert, update on public.insight_log to authenticated;

-- carelink_worker: write what the sync produces
grant select, insert, update on
  public.glucose_readings, public.insulin_events, public.meal_markers, public.device_events,
  public.pump_status_snapshots, public.carelink_metric_snapshots, public.sync_state
to carelink_worker;
grant select on public.profiles to carelink_worker;
grant update (timezone) on public.profiles to carelink_worker;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles                  enable row level security;
alter table public.consent_versions          enable row level security;
alter table public.consent_records           enable row level security;
alter table public.glucose_readings          enable row level security;
alter table public.insulin_events            enable row level security;
alter table public.meal_markers              enable row level security;
alter table public.device_events             enable row level security;
alter table public.pump_status_snapshots     enable row level security;
alter table public.carelink_metric_snapshots enable row level security;
alter table public.daily_summaries           enable row level security;
alter table public.context_tags              enable row level security;
alter table public.meal_annotations          enable row level security;
alter table public.insight_log               enable row level security;
alter table public.sync_state                enable row level security;

-- Own-row read for every user table.
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'consent_records', 'glucose_readings', 'insulin_events', 'meal_markers',
    'device_events', 'pump_status_snapshots', 'carelink_metric_snapshots', 'daily_summaries',
    'context_tags', 'meal_annotations', 'insight_log', 'sync_state'
  ] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (user_id = (select app.current_user_id()))',
      t || '_select_own', t);
  end loop;
end
$$;

create policy consent_versions_read on public.consent_versions
  for select to authenticated using (true);

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (user_id = (select app.current_user_id()))
  with check (user_id = (select app.current_user_id()));

-- Annotations: full CRUD on own rows.
do $$
declare t text;
begin
  foreach t in array array['context_tags', 'meal_annotations'] loop
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (user_id = (select app.current_user_id()))',
      t || '_insert_own', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (user_id = (select app.current_user_id())) with check (user_id = (select app.current_user_id()))',
      t || '_update_own', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (user_id = (select app.current_user_id()))',
      t || '_delete_own', t);
  end loop;
end
$$;

create policy insight_log_insert_own on public.insight_log
  for insert to authenticated with check (user_id = (select app.current_user_id()));
create policy insight_log_update_own on public.insight_log
  for update to authenticated
  using (user_id = (select app.current_user_id()))
  with check (user_id = (select app.current_user_id()));

-- Worker: explicit, table by table (ADR-0016).
do $$
declare t text;
begin
  foreach t in array array[
    'glucose_readings', 'insulin_events', 'meal_markers', 'device_events',
    'pump_status_snapshots', 'carelink_metric_snapshots', 'sync_state', 'profiles'
  ] loop
    execute format('create policy %I on public.%I for select to carelink_worker using (true)', t || '_worker_select', t);
    execute format('create policy %I on public.%I for update to carelink_worker using (true) with check (true)', t || '_worker_update', t);
  end loop;
  foreach t in array array[
    'glucose_readings', 'insulin_events', 'meal_markers', 'device_events',
    'pump_status_snapshots', 'carelink_metric_snapshots', 'sync_state'
  ] loop
    execute format('create policy %I on public.%I for insert to carelink_worker with check (true)', t || '_worker_insert', t);
  end loop;
end
$$;
