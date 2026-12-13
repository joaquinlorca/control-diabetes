-- Isolation between two synthetic users.
begin;
select plan(14);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated'),
       ('00000000-0000-4000-8000-00000000000b', 'b@example.test', 'authenticated', 'authenticated');

-- Synthetic readings (not real data).
insert into public.glucose_readings (user_id, ts, mg_dl) values
  ('00000000-0000-4000-8000-00000000000a', '2026-12-01T10:00:00Z', 111),
  ('00000000-0000-4000-8000-00000000000a', '2026-12-01T10:05:00Z', 112),
  ('00000000-0000-4000-8000-00000000000b', '2026-12-01T10:00:00Z', 222);
insert into public.context_tags (user_id, kind, start_at)
values ('00000000-0000-4000-8000-00000000000b', 'exercise', '2026-12-01T09:00:00Z');

select is((select count(*)::int from public.profiles), 2, 'new auth users get a profile');
select is((select count(*)::int from public.sync_state), 2, 'new auth users get a sync_state');

-- As user A
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';

select is((select count(*)::int from public.glucose_readings), 2, 'A sees only own readings');
select is((select count(*)::int from public.glucose_readings
           where user_id = '00000000-0000-4000-8000-00000000000b'), 0, 'A cannot see B readings');
select is((select count(*)::int from public.context_tags), 0, 'A cannot see B annotations');
select is((select count(*)::int from public.profiles), 1, 'A sees only own profile');

select throws_ok(
  $$insert into public.glucose_readings (user_id, ts, mg_dl)
    values ('00000000-0000-4000-8000-00000000000a', '2026-12-01T11:00:00Z', 100)$$,
  '42501', null, 'users cannot write CareLink data');

select lives_ok(
  $$insert into public.context_tags (kind, start_at) values ('stress', '2026-12-01T12:00:00Z')$$,
  'A can add an own annotation (user_id defaults to the caller)');

select throws_ok(
  $$insert into public.context_tags (user_id, kind, start_at)
    values ('00000000-0000-4000-8000-00000000000b', 'stress', '2026-12-01T12:00:00Z')$$,
  '42501', null, 'A cannot write an annotation for B');

update public.profiles set timezone = 'America/Punta_Arenas'
  where user_id = '00000000-0000-4000-8000-00000000000b';
select throws_ok(
  $$update public.profiles set user_id = '00000000-0000-4000-8000-00000000000b'$$,
  '42501', null, 'A cannot change profile ownership');

select throws_ok($$select * from private.source_credentials$$, '42501', null,
  'authenticated cannot read private credentials');

reset role;
select is((select timezone from public.profiles where user_id = '00000000-0000-4000-8000-00000000000b'),
  'America/Santiago', 'A cannot update B profile');

-- As anon
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$select * from public.glucose_readings$$, '42501', null, 'anon cannot read readings');
select throws_ok($$select public.delete_my_account()$$, '42501', null, 'anon cannot call delete_my_account');

select * from finish();
rollback;
