-- carelink_worker can do the sync, and nothing else (ADR-0016).
begin;
select plan(8);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated');
insert into public.context_tags (user_id, kind, start_at)
values ('00000000-0000-4000-8000-00000000000a', 'exercise', '2026-12-01T09:00:00Z');

-- postgres created the role (ADMIN) but needs SET to impersonate it in tests.
grant carelink_worker to postgres with inherit false, set true;
-- pgTAP lives in the extensions schema (test-only grant, rolled back).
grant usage on schema extensions to carelink_worker;
set local role carelink_worker;

select lives_ok(
  $$insert into public.glucose_readings (user_id, ts, mg_dl)
    values ('00000000-0000-4000-8000-00000000000a', '2026-12-01T10:00:00Z', 120)
    on conflict (user_id, ts) do update set mg_dl = excluded.mg_dl$$,
  'worker upserts readings');
select throws_ok($$delete from public.glucose_readings$$, '42501', null, 'worker cannot delete readings');
select throws_ok($$select * from public.context_tags$$, '42501', null, 'worker cannot read annotations');
select throws_ok($$select * from auth.users$$, '42501', null, 'worker cannot read auth.users');
select lives_ok(
  $$insert into private.carepartner_accounts (label) values ('cp-test')$$,
  'worker registers a care partner account');
select lives_ok(
  $$insert into private.sync_runs (outcome) values ('ok')$$,
  'worker logs a sync run');
select throws_ok($$delete from private.sync_runs$$, '42501', null, 'worker cannot delete sync runs');
select throws_ok($$select * from private.pending_unfollows$$, '42501', null,
  'worker cannot read pending unfollows');

select * from finish();
rollback;
