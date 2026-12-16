-- Annotations (ADR-0013, Stage 3): full CRUD on own rows only, checks on
-- values, no access for anon or the worker. Synthetic users only.
begin;
select plan(20);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-0000000000a1', 'a@example.test', 'authenticated', 'authenticated'),
       ('00000000-0000-4000-8000-0000000000b1', 'b@example.test', 'authenticated', 'authenticated');

-- B's rows (seeded as superuser).
insert into public.meal_annotations (id, user_id, ts, description, carbs_estimate_g, source, high_fat_protein)
values ('11111111-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1',
        '2026-12-10T23:00:00Z', 'pizza', 90, 'user', true);
insert into public.context_tags (id, user_id, kind, start_at)
values ('22222222-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1',
        'exercise', '2026-12-10T20:00:00Z');

select has_column('public', 'meal_annotations', 'high_fat_protein', 'meal_annotations has high_fat_protein');
select col_is_null('public', 'meal_annotations', 'high_fat_protein', 'high_fat_protein is optional');

-- As user A
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}';

select lives_ok(
  $$insert into public.meal_annotations (ts, description, carbs_estimate_g, source, high_fat_protein)
    values ('2026-12-12T23:00:00Z', '5 pedazos de pizza', 100, 'claude_vision', true)$$,
  'A annotates a meal (user_id defaults to the caller)');
select lives_ok(
  $$insert into public.context_tags (kind, start_at, end_at, note)
    values ('exercise', '2026-12-12T20:00:00Z', '2026-12-12T21:00:00Z', 'trote')$$,
  'A adds a context tag');
select is((select count(*)::int from public.meal_annotations), 1, 'A sees only its own meal');
select is((select count(*)::int from public.context_tags), 1, 'A sees only its own tag');
select is((select user_id from public.meal_annotations),
          '00000000-0000-4000-8000-0000000000a1'::uuid, 'A meal belongs to A');

select throws_ok(
  $$insert into public.meal_annotations (user_id, ts, description, source)
    values ('00000000-0000-4000-8000-0000000000b1', now(), 'x', 'user')$$,
  '42501', null, 'A cannot annotate a meal for B');
select throws_ok(
  $$insert into public.meal_annotations (ts, description, source) values (now(), '', 'user')$$,
  '23514', null, 'empty description rejected');
select throws_ok(
  $$insert into public.meal_annotations (ts, description, source) values (now(), 'x', 'llm')$$,
  '23514', null, 'unknown source rejected');
select throws_ok(
  $$insert into public.meal_annotations (ts, description, carbs_estimate_g, source) values (now(), 'x', 2000, 'user')$$,
  '23514', null, 'absurd carb estimate rejected');
select throws_ok(
  $$insert into public.context_tags (kind, start_at) values ('insulin_change', now())$$,
  '23514', null, 'unknown tag kind rejected');
select throws_ok(
  $$insert into public.context_tags (kind, start_at, end_at) values ('stress', now(), now() - interval '1 hour')$$,
  '23514', null, 'tag ending before it starts rejected');

-- Updates and deletes never reach B's rows.
update public.meal_annotations set description = 'hacked' where id = '11111111-0000-4000-8000-000000000001';
delete from public.meal_annotations where id = '11111111-0000-4000-8000-000000000001';
delete from public.context_tags where id = '22222222-0000-4000-8000-000000000001';
select throws_ok(
  $$update public.meal_annotations set user_id = '00000000-0000-4000-8000-0000000000b1'$$,
  '42501', null, 'A cannot hand its annotation over to B');
select lives_ok($$update public.meal_annotations set high_fat_protein = false$$, 'A edits its own meal');
select lives_ok($$delete from public.context_tags$$, 'A deletes its own tag');
select is((select count(*)::int from public.context_tags), 0, 'A tag is gone');

reset role;
select is((select description from public.meal_annotations where id = '11111111-0000-4000-8000-000000000001'),
          'pizza', 'B meal untouched by A update/delete');
select is((select count(*)::int from public.context_tags where user_id = '00000000-0000-4000-8000-0000000000b1'),
          1, 'B tag untouched by A delete');

-- anon has no access at all.
set local role anon;
select throws_ok($$select * from public.meal_annotations$$, '42501', null, 'anon cannot read annotations');
reset role;

select * from finish();
rollback;
