-- insight_log (ADR-0014, Stage 4): each user records and reads only which of
-- their own highlights were delivered; upsert (insert + update) works through
-- RLS; no delete for users; no access for anon or the worker. Synthetic users.
begin;
select plan(12);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-0000000000a4', 'a@example.test', 'authenticated', 'authenticated'),
       ('00000000-0000-4000-8000-0000000000b4', 'b@example.test', 'authenticated', 'authenticated');

-- B's row (seeded as superuser).
insert into public.insight_log (user_id, insight_key, delivered_at)
values ('00000000-0000-4000-8000-0000000000b4', 'night:2026-12-10', '2026-12-10T11:00:00Z');

-- As user A
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-0000000000a4","role":"authenticated"}';

select is((select count(*)::int from public.insight_log), 0, 'A does not see B insights');
select lives_ok(
  $$insert into public.insight_log (insight_key, delivered_at)
    values ('night:2026-12-10', '2026-12-10T11:30:00Z')$$,
  'A records a delivered insight (user_id defaults to the caller)');
-- The same upsert PostgREST runs for markInsightsDelivered.
select lives_ok(
  $$insert into public.insight_log (insight_key, delivered_at)
    values ('night:2026-12-10', '2026-12-11T11:30:00Z'), ('pattern:nocturnal_hypos', '2026-12-11T11:30:00Z')
    on conflict (user_id, insight_key) do update set delivered_at = excluded.delivered_at$$,
  'A upserts: refreshes an existing key and adds a new one');
select is((select count(*)::int from public.insight_log), 2, 'A sees its two keys');
select is((select delivered_at from public.insight_log where insight_key = 'night:2026-12-10'),
          '2026-12-11T11:30:00Z'::timestamptz, 'upsert refreshed delivered_at');
select throws_ok(
  $$insert into public.insight_log (user_id, insight_key)
    values ('00000000-0000-4000-8000-0000000000b4', 'x')$$,
  '42501', null, 'A cannot record an insight for B');
select throws_ok(
  $$insert into public.insight_log (insight_key) values ('')$$,
  '23514', null, 'empty key rejected');

update public.insight_log set delivered_at = now() where user_id = '00000000-0000-4000-8000-0000000000b4';
select throws_ok($$delete from public.insight_log$$, '42501', null, 'users cannot delete the log');

reset role;
select is((select delivered_at from public.insight_log
           where user_id = '00000000-0000-4000-8000-0000000000b4'),
          '2026-12-10T11:00:00Z'::timestamptz, 'B row untouched by A update');

set local role anon;
select throws_ok($$select * from public.insight_log$$, '42501', null, 'anon cannot read the log');
reset role;

-- postgres created the role (ADMIN) but needs SET to impersonate it in tests.
grant carelink_worker to postgres with inherit false, set true;
grant usage on schema extensions to carelink_worker; -- pgTAP functions only, rolled back
set local role carelink_worker;
select throws_ok($$select * from public.insight_log$$, '42501', null, 'the worker cannot read the log');
reset role;

-- Account deletion removes the log with the user (on delete cascade).
delete from auth.users where id = '00000000-0000-4000-8000-0000000000a4';
select is((select count(*)::int from public.insight_log
           where user_id = '00000000-0000-4000-8000-0000000000a4'), 0, 'deleting the user deletes its log');

select * from finish();
rollback;
