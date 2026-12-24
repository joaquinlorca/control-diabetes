-- Automated CareLink onboarding (ADR-0025): request_carelink_link,
-- my_onboarding_status, cancel_my_onboarding and delete_my_account.
-- Synthetic users, accounts and usernames only.
begin;
select plan(49);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000000c', 'c@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000000e', 'e@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000000f', 'f@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000011', 'g1@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000012', 'g2@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000013', 'g3@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000014', 'g4@example.test', 'authenticated', 'authenticated');

insert into private.carepartner_accounts (id, label, display_name)
values ('00000000-0000-4000-8000-0000000000c1', 'cp-01', 'Glico 01');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d1', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c1',
        '\x00', '\x000000000000000000000000', '\x00', 1);
-- F is already linked (like the admin) and has no onboarding row.
insert into private.user_source_links (user_id, credential_id, patient_username)
values ('00000000-0000-4000-8000-00000000000f', '00000000-0000-4000-8000-0000000000d1', 'Synthetic-F');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.request_carelink_link(text)', 'execute'), 'anon cannot request a link');
select ok(not has_function_privilege('anon', 'public.my_onboarding_status()', 'execute'), 'anon cannot read onboarding status');
select ok(not has_function_privilege('anon', 'public.cancel_my_onboarding()', 'execute'), 'anon cannot cancel onboarding');
select ok(has_function_privilege('authenticated', 'public.request_carelink_link(text)', 'execute'), 'authenticated can request a link');
select ok(has_function_privilege('authenticated', 'public.my_onboarding_status()', 'execute'), 'authenticated can read onboarding status');
select ok(has_function_privilege('authenticated', 'public.cancel_my_onboarding()', 'execute'), 'authenticated can cancel onboarding');
select ok(not has_function_privilege('authenticated', 'private.account_free_slots(uuid)', 'execute'), 'authenticated cannot call account_free_slots');

select ok(has_table_privilege('carelink_worker', 'private.onboarding_requests', 'select'), 'worker reads onboarding_requests');
select ok(has_table_privilege('carelink_worker', 'private.onboarding_requests', 'update'), 'worker updates onboarding_requests');
select ok(not has_table_privilege('carelink_worker', 'private.onboarding_requests', 'delete'), 'worker cannot delete onboarding_requests');
select ok(has_table_privilege('carelink_worker', 'private.ops_alerts', 'insert'), 'worker inserts ops_alerts');
select ok(has_table_privilege('carelink_worker', 'private.ops_alerts', 'update'), 'worker updates ops_alerts');

select is((select count(*)::int from public.consent_versions where version = '2026-12-v2'), 1, 'consent 2026-12-v2 is published');

-- ---------------------------------------------------------------------------
-- Validation
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"role":"authenticated"}';
select throws_ok($$select public.request_carelink_link('synthetic-x')$$, 'P0001', 'not_authenticated', 'requires a signed-in user');

set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$select public.request_carelink_link('synthetic-a')$$, 'P0001', 'consent_required', 'no consent -> consent_required');
reset role;

-- Only the previous version: still not enough.
insert into public.consent_records (user_id, version) values ('00000000-0000-4000-8000-00000000000a', '2026-12-v1');
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$select public.request_carelink_link('synthetic-a')$$, 'P0001', 'consent_required', 'old consent version -> consent_required');
reset role;

insert into public.consent_records (user_id, version)
select id, '2026-12-v2' from auth.users where email like '%@example.test';

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select throws_ok($$select public.request_carelink_link('ab')$$, 'P0001', 'invalid_username', 'too short -> invalid_username');
select throws_ok($$select public.request_carelink_link('bad name!')$$, 'P0001', 'invalid_username', 'bad characters -> invalid_username');
select throws_ok($$select public.request_carelink_link('x@y.cl')$$, 'P0001', 'looks_like_email', 'email -> looks_like_email');

-- ---------------------------------------------------------------------------
-- A requests a link: queued on cp-01
-- ---------------------------------------------------------------------------
select is((public.request_carelink_link(' Synthetic-A '))->>'status', 'queued', 'A is queued');
select is((public.my_onboarding_status())->>'display_name', 'Glico 01', 'A sees the display name of the assigned account');
select is(
  (select array_agg(k order by k) from jsonb_object_keys(public.my_onboarding_status()) k),
  array['display_name', 'linked_at', 'requested_at', 'sent_at', 'status'],
  'status exposes no username and no ids');
-- Direct reads of the private table are denied.
select throws_ok($$select * from private.onboarding_requests$$, '42501', null, 'authenticated cannot read onboarding_requests');
reset role;

select is((select lower(btrim(patient_username)) from private.onboarding_requests
           where user_id = '00000000-0000-4000-8000-00000000000a'), 'synthetic-a', 'username stored comparable');
select is(private.account_free_slots('00000000-0000-4000-8000-0000000000c1'), 3, 'free slots = 5 - 1 link - 1 queued');

-- ---------------------------------------------------------------------------
-- B collides with A (pending request) and with F (active link)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000b","role":"authenticated"}';
select throws_ok($$select public.request_carelink_link('synthetic-a')$$, 'P0001', 'username_taken', 'same username as A -> username_taken');
select throws_ok($$select public.request_carelink_link(' synthetic-f ')$$, 'P0001', 'username_taken', 'username of an active link -> username_taken');
select is((public.my_onboarding_status())->>'status', 'none', 'B has nothing after the collisions');

-- F is already linked.
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000f","role":"authenticated"}';
select throws_ok($$select public.request_carelink_link('synthetic-f2')$$, 'P0001', 'already_linked', 'linked user -> already_linked');
select is((public.my_onboarding_status())->>'status', 'linked', 'linked user without a row -> linked');

-- E has nothing.
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000e","role":"authenticated"}';
select is((public.my_onboarding_status())->>'status', 'none', 'user without anything -> none');

-- A cancels the queued request.
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select lives_ok($$select public.cancel_my_onboarding()$$, 'A cancels');
reset role;
select is((select count(*)::int from private.onboarding_requests where user_id = '00000000-0000-4000-8000-00000000000a'),
          0, 'cancel removes a queued row');

-- ---------------------------------------------------------------------------
-- Capacity: cp-01 with capacity 1 and one active link (F) -> no_capacity
-- ---------------------------------------------------------------------------
update private.carepartner_accounts set capacity = 1 where label = 'cp-01';
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000c","role":"authenticated"}';
select is((public.request_carelink_link('synthetic-c'))->>'status', 'no_capacity', 'full pool -> no_capacity');
select is((public.my_onboarding_status())->>'display_name', null, 'no_capacity has no display name');
reset role;
select is((select carepartner_account_id from private.onboarding_requests
           where user_id = '00000000-0000-4000-8000-00000000000c'), null, 'no_capacity has no account');

-- ---------------------------------------------------------------------------
-- Two accounts: cp-01 with 4 used, cp-02 with 1 used -> cp-02
-- ---------------------------------------------------------------------------
update private.carepartner_accounts set capacity = 5 where label = 'cp-01';
insert into private.onboarding_requests (user_id, carepartner_account_id, patient_username, status) values
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-0000000000c1', 'synthetic-g1', 'queued'),
  ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-0000000000c1', 'synthetic-g2', 'request_sent'),
  ('00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-0000000000c1', 'synthetic-g3', 'queued');
insert into private.carepartner_accounts (id, label, display_name)
values ('00000000-0000-4000-8000-0000000000c2', 'cp-02', 'Glico 02');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d2', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c2',
        '\x00', '\x000000000000000000000000', '\x00', 1);
insert into private.user_source_links (user_id, credential_id, patient_username)
values ('00000000-0000-4000-8000-000000000014', '00000000-0000-4000-8000-0000000000d2', 'synthetic-g4');
select is(private.account_free_slots('00000000-0000-4000-8000-0000000000c1'), 1, 'cp-01 has 1 free slot');
select is(private.account_free_slots('00000000-0000-4000-8000-0000000000c2'), 4, 'cp-02 has 4 free slots');

-- C retries: the no_capacity row is replaced and the emptier account wins.
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000c","role":"authenticated"}';
select is(public.request_carelink_link('synthetic-c'),
          '{"status":"queued","display_name":"Glico 02"}'::jsonb, 'C is queued on the account with more free slots');
reset role;
select is((select count(*)::int from private.onboarding_requests where user_id = '00000000-0000-4000-8000-00000000000c'),
          1, 'the previous row was replaced');

-- ---------------------------------------------------------------------------
-- OAuth-client tokens (connector): web only
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000b","role":"authenticated","client_id":"synthetic-client"}';
select throws_ok($$select public.request_carelink_link('synthetic-b')$$, '42501', null, 'OAuth client cannot request a link');
select throws_ok($$select public.my_onboarding_status()$$, '42501', null, 'OAuth client cannot read onboarding status');
select throws_ok($$select public.cancel_my_onboarding()$$, '42501', null, 'OAuth client cannot cancel onboarding');
reset role;

-- ---------------------------------------------------------------------------
-- request_sent: no cancel, no new request; account deletion queues an unfollow
-- ---------------------------------------------------------------------------
update private.onboarding_requests set status = 'request_sent', sent_at = now()
  where user_id = '00000000-0000-4000-8000-00000000000c';
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000c","role":"authenticated"}';
select throws_ok($$select public.request_carelink_link('synthetic-c2')$$, 'P0001', 'request_in_progress', 'request_sent -> request_in_progress');
select lives_ok($$select public.cancel_my_onboarding()$$, 'cancel in request_sent does not fail');
reset role;
select is((select status from private.onboarding_requests where user_id = '00000000-0000-4000-8000-00000000000c'),
          'request_sent', 'cancel keeps a request_sent row');

set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000c","role":"authenticated"}';
select lives_ok($$select public.delete_my_account()$$, 'C deletes the account');
reset role;
select is((select count(*)::int from private.pending_unfollows where patient_username = 'synthetic-c'), 1,
          'unfollow queued for the sent request');
select is((select count(*)::int from private.onboarding_requests where user_id = '00000000-0000-4000-8000-00000000000c'),
          0, 'onboarding row is gone');

select * from finish();
rollback;
