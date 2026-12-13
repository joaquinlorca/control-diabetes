-- "Borrar mi cuenta y todos mis datos" (CLAUDE.md principle 6).
begin;
select plan(9);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated'),
       ('00000000-0000-4000-8000-00000000000b', 'b@example.test', 'authenticated', 'authenticated');

insert into private.carepartner_accounts (id, label) values ('00000000-0000-4000-8000-0000000000c1', 'cp-01');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d1', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c1',
        '\x00', '\x000000000000000000000000', '\x00', 1);
insert into private.user_source_links (user_id, credential_id, patient_username) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'synthetic-patient-a'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'synthetic-patient-b');

insert into public.glucose_readings (user_id, ts, mg_dl) values
  ('00000000-0000-4000-8000-00000000000a', '2026-12-01T10:00:00Z', 111),
  ('00000000-0000-4000-8000-00000000000b', '2026-12-01T10:00:00Z', 222);
insert into public.insulin_events (user_id, ts, kind, units)
values ('00000000-0000-4000-8000-00000000000a', '2026-12-01T10:00:00Z', 'auto_basal', 0.1);
insert into public.meal_annotations (user_id, ts, description, source)
values ('00000000-0000-4000-8000-00000000000a', '2026-12-01T10:00:00Z', 'synthetic meal', 'user');
insert into public.consent_records (user_id, version)
values ('00000000-0000-4000-8000-00000000000a', '2026-12-v1');
insert into private.sync_runs (user_id, outcome) values ('00000000-0000-4000-8000-00000000000a', 'ok');

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select lives_ok($$select public.delete_my_account()$$, 'user A deletes their account');
reset role;

select is((select count(*)::int from auth.users where id = '00000000-0000-4000-8000-00000000000a'), 0,
  'auth user is gone');
select is(
  (select count(*)::int from (
     select user_id from public.profiles union all
     select user_id from public.glucose_readings union all
     select user_id from public.insulin_events union all
     select user_id from public.meal_annotations union all
     select user_id from public.consent_records union all
     select user_id from public.sync_state union all
     select user_id from private.user_source_links) x
   where user_id = '00000000-0000-4000-8000-00000000000a'),
  0, 'no rows of A remain in user tables');
select is((select count(*)::int from private.sync_runs where user_id is not null
           and user_id = '00000000-0000-4000-8000-00000000000a'), 0, 'sync_runs are detached from A');
select is((select count(*)::int from private.pending_unfollows where patient_username = 'synthetic-patient-a'), 1,
  'unfollow queued for the admin');
select is((select count(*)::int from public.glucose_readings
           where user_id = '00000000-0000-4000-8000-00000000000b'), 1, 'B data is untouched');
select is((select count(*)::int from private.source_credentials), 1, 'shared service credential is kept');

-- Every table with a user_id column cascades from auth.users (guards new tables).
select is(
  (select count(*)::int from information_schema.columns c
    where c.table_schema in ('public', 'private') and c.column_name = 'user_id'
      and not exists (
        select 1 from pg_constraint k
        join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
        where k.contype = 'f' and k.confrelid = 'auth.users'::regclass
          and k.conrelid = (quote_ident(c.table_schema) || '.' || quote_ident(c.table_name))::regclass
          and a.attname = 'user_id')),
  0, 'every user_id column references auth.users');

set local role authenticated;
set local request.jwt.claims to '{"role":"authenticated"}';
select throws_ok($$select public.delete_my_account()$$, '28000', null, 'requires a signed-in user');

select * from finish();
rollback;
