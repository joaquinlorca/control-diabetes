-- Adaptive sync schedule (ADR-0004), single implementation in SQL.
begin;
select plan(8);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated');
insert into private.carepartner_accounts (id, label) values ('00000000-0000-4000-8000-0000000000c1', 'cp-01');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d1', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c1',
        '\x00', '\x000000000000000000000000', '\x00', 1);
insert into private.user_source_links (user_id, credential_id, patient_username)
values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'synthetic-patient');

create temp table t_now as select '2026-12-13T12:00:00Z'::timestamptz as now;

select is((select count(*)::int from private.due_links((select now from t_now))), 1, 'never attempted -> due');

-- Background user (no MCP call): every 30 min
update public.sync_state set last_attempt_at = (select now from t_now) - interval '10 minutes';
select is((select count(*)::int from private.due_links((select now from t_now))), 0, 'background, 10 min ago -> not due');
update public.sync_state set last_attempt_at = (select now from t_now) - interval '29 minutes 45 seconds';
select is((select count(*)::int from private.due_links((select now from t_now))), 1, 'background, ~30 min ago -> due (slack)');

-- Active user (MCP call in the last 20 min): every 5 min
update public.sync_state set last_seen_at = (select now from t_now) - interval '3 minutes',
                             last_attempt_at = (select now from t_now) - interval '4 minutes 45 seconds';
select is((select count(*)::int from private.due_links((select now from t_now))), 1, 'active, 4m45s ago -> due');
update public.sync_state set last_attempt_at = (select now from t_now) - interval '2 minutes';
select is((select count(*)::int from private.due_links((select now from t_now))), 0, 'active, 2 min ago -> not due');

-- Lease held by another run
update public.sync_state set last_attempt_at = null;
update private.carepartner_accounts set locked_until = (select now from t_now) + interval '1 minute';
select is((select count(*)::int from private.due_links((select now from t_now))), 0, 'account locked -> not due');
update private.carepartner_accounts set locked_until = (select now from t_now) - interval '1 second';
select is((select count(*)::int from private.due_links((select now from t_now))), 1, 'expired lease -> due');

-- needs_relogin: never retried automatically (ADR-0010)
update private.source_credentials set status = 'needs_relogin';
select is((select count(*)::int from private.due_links((select now from t_now))), 0, 'needs_relogin -> not due');

select * from finish();
rollback;
