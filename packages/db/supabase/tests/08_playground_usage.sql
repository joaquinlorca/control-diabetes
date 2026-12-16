-- Public demo counters (ADR-0022). Synthetic hashes only.
begin;
select plan(13);

select ok(has_function_privilege('anon', 'public.playground_take(text)', 'execute'), 'anon can count a question');
select ok(not has_table_privilege('anon', 'private.playground_usage', 'select'), 'anon cannot read the counters');
select ok(not has_table_privilege('authenticated', 'private.playground_usage', 'update'), 'nobody writes the counters directly');

set local role anon;
select throws_ok($$select public.playground_take('1.2.3.4')$$, '22023', null, 'raw IPs are rejected');

-- 10 questions per IP per day.
select is((public.playground_take(repeat('a', 64)))->>'remaining', '9', 'first question leaves 9');
select is(
  (select count(*)::int from generate_series(1, 9) g where (public.playground_take(repeat('a', 64)))->>'allowed' = 'true'),
  9, 'questions 2 to 10 are allowed');
select is((public.playground_take(repeat('a', 64)))->>'reason', 'ip', 'the 11th question is refused by IP');
select is((public.playground_take(repeat('b', 64)))->>'allowed', 'true', 'another IP is not affected');
reset role;

select is((select count from private.playground_usage where bucket = 'ip:' || repeat('a', 64)), 10,
          'a refused question is not counted');
select is((select count from private.playground_usage where bucket = 'global'), 11, 'global total counts every IP');

-- 200 questions per day in total; the refused IP keeps its question.
update private.playground_usage set count = 200 where bucket = 'global';
set local role anon;
select is((public.playground_take(repeat('c', 64)))->>'reason', 'global', 'the global cap refuses');
reset role;
select is((select count from private.playground_usage where bucket = 'ip:' || repeat('c', 64)), 0,
          'the IP gets its question back when the global cap refuses');

-- Old days are deleted on the next call.
insert into private.playground_usage (bucket, day, count)
  values ('ip:' || repeat('d', 64), (now() at time zone 'utc')::date - 3, 1);
set local role anon;
select public.playground_take(repeat('e', 64));
reset role;
select is((select count(*)::int from private.playground_usage where day < (now() at time zone 'utc')::date - 1), 0,
          'rows older than yesterday are deleted');

select * from finish();
rollback;
