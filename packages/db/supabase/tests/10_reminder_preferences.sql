-- Reminder preference on profiles (ADR-0024): each user sets only their own
-- infusion_set_change_days, within 1-7; other profile columns stay as they
-- were granted; anon and the worker cannot change it. Synthetic users only.
begin;
select plan(9);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-0000000000a5', 'a@example.test', 'authenticated', 'authenticated'),
       ('00000000-0000-4000-8000-0000000000b5', 'b@example.test', 'authenticated', 'authenticated');

select col_is_null('public', 'profiles', 'infusion_set_change_days', 'the preference is optional');
select is((select infusion_set_change_days from public.profiles
           where user_id = '00000000-0000-4000-8000-0000000000a5'), null::smallint, 'unknown by default');

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-0000000000a5","role":"authenticated"}';

select lives_ok($$update public.profiles set infusion_set_change_days = 3$$, 'A sets its own interval');
select is((select infusion_set_change_days from public.profiles), 3::smallint, 'A reads it back');
select throws_ok($$update public.profiles set infusion_set_change_days = 0$$,
  '23514', null, 'below 1 day rejected');
select throws_ok($$update public.profiles set infusion_set_change_days = 8$$,
  '23514', null, 'above 7 days rejected');
select throws_ok($$update public.profiles set created_at = now()$$,
  '42501', null, 'other columns are still not writable');
update public.profiles set infusion_set_change_days = 2
  where user_id = '00000000-0000-4000-8000-0000000000b5';

reset role;
select is((select infusion_set_change_days from public.profiles
           where user_id = '00000000-0000-4000-8000-0000000000b5'), null::smallint, 'B untouched by A');

set local role anon;
select throws_ok($$update public.profiles set infusion_set_change_days = 3$$,
  '42501', null, 'anon cannot set it');
reset role;

select * from finish();
rollback;
