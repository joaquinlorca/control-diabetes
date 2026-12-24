-- Onboarding discovery schedule (ADR-0025): private.discovery_due_accounts.
-- Synthetic users, accounts and usernames only.
begin;
select plan(9);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated');
insert into private.carepartner_accounts (id, label) values ('00000000-0000-4000-8000-0000000000c1', 'cp-01');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d1', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c1',
        '\x00', '\x000000000000000000000000', '\x00', 1);

create temp table t_now as select '2026-12-17T12:00:00Z'::timestamptz as now;

select ok(has_function_privilege('carelink_worker', 'private.discovery_due_accounts(timestamptz)', 'execute'),
          'worker can call discovery_due_accounts');
select ok(not has_function_privilege('authenticated', 'private.discovery_due_accounts(timestamptz)', 'execute'),
          'authenticated cannot call discovery_due_accounts');

select is((select count(*)::int from private.discovery_due_accounts((select now from t_now))), 0,
          'no request_sent -> not due');

insert into private.onboarding_requests (user_id, carepartner_account_id, patient_username, status, sent_at)
values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'synthetic-a',
        'request_sent', (select now from t_now) - interval '1 day');
select is((select count(*)::int from private.discovery_due_accounts((select now from t_now))), 1,
          'request_sent, never discovered -> due');

update private.carepartner_accounts set last_discovery_at = (select now from t_now) - interval '5 minutes';
select is((select count(*)::int from private.discovery_due_accounts((select now from t_now))), 0,
          'discovered 5 min ago -> not due');

update private.carepartner_accounts set last_discovery_at = (select now from t_now) - interval '11 minutes';
select is((select carepartner_account_id from private.discovery_due_accounts((select now from t_now))),
          '00000000-0000-4000-8000-0000000000c1'::uuid, 'discovered 11 min ago -> due');

update private.carepartner_accounts set status = 'relogin_expected';
select is((select count(*)::int from private.discovery_due_accounts((select now from t_now))), 0,
          'relogin_expected account -> not due');

update private.carepartner_accounts set status = 'active';
update private.source_credentials set status = 'needs_relogin';
select is((select count(*)::int from private.discovery_due_accounts((select now from t_now))), 0,
          'credential needs_relogin -> not due');

update private.source_credentials set status = 'active';
update private.onboarding_requests set status = 'expired';
select is((select count(*)::int from private.discovery_due_accounts((select now from t_now))), 0,
          'only expired onboarding -> not due');

select * from finish();
rollback;
