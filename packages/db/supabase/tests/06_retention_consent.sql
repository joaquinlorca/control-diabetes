-- Retention (ADR-0009) and versioned consent.
begin;
select plan(8);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated');

insert into public.glucose_readings (user_id, ts, mg_dl) values
  ('00000000-0000-4000-8000-00000000000a', '2025-06-01T15:00:00Z', 100),  -- old, compacted day
  ('00000000-0000-4000-8000-00000000000a', '2025-06-02T15:00:00Z', 100),  -- old, NOT compacted
  ('00000000-0000-4000-8000-00000000000a', '2026-12-01T15:00:00Z', 100);  -- recent
insert into public.daily_summaries (user_id, day, timezone, metrics, analytics_version)
values ('00000000-0000-4000-8000-00000000000a', '2025-06-01', 'America/Santiago', '{}', 'test');
insert into public.pump_status_snapshots (user_id, captured_at) values
  ('00000000-0000-4000-8000-00000000000a', '2025-06-01T15:00:00Z'),
  ('00000000-0000-4000-8000-00000000000a', '2026-12-01T15:00:00Z');
insert into private.sync_runs (outcome, started_at) values ('ok', '2026-10-01T00:00:00Z'), ('ok', '2026-12-12T00:00:00Z');

select lives_ok($$select private.run_retention('2026-12-13T12:00:00Z')$$, 'retention runs');
select is((select count(*)::int from public.glucose_readings), 2, 'only the compacted old day was deleted');
select is((select count(*)::int from public.glucose_readings where ts = '2025-06-02T15:00:00Z'), 1,
  'old readings without a daily summary are kept');
select is((select count(*)::int from public.pump_status_snapshots), 1, 'old snapshots deleted');
select is((select count(*)::int from private.sync_runs), 1, 'sync_runs older than 30 days deleted');

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select isnt(public.record_consent('2026-12-v1'), null, 'consent recorded for a published version');
select throws_ok($$select public.record_consent('1999-01-v9')$$, '22023', null, 'unknown version rejected');
select throws_ok(
  $$insert into public.consent_records (user_id, version) values ('00000000-0000-4000-8000-00000000000a', '2026-12-v1')$$,
  '42501', null, 'consent is only written through record_consent');

select * from finish();
rollback;
