-- disconnect_my_carelink() (ADR-0026): removes the user's own link and
-- onboarding, queues unfollows, keeps synced data, never touches other users.
-- Synthetic users, accounts and usernames only.
begin;
select plan(14);

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000000c', 'c@example.test', 'authenticated', 'authenticated');
insert into public.consent_records (user_id, version) values
  ('00000000-0000-4000-8000-00000000000a', '2026-12-v2'),
  ('00000000-0000-4000-8000-00000000000b', '2026-12-v2'),
  ('00000000-0000-4000-8000-00000000000c', '2026-12-v2');
insert into private.carepartner_accounts (id, label, display_name)
values ('00000000-0000-4000-8000-0000000000c1', 'cp-01', 'Glico 01');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d1', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c1',
        '\x00', '\x000000000000000000000000', '\x00', 1);
-- A: linked. B: linked (must stay untouched). C: request already sent.
insert into private.user_source_links (user_id, credential_id, patient_username) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'synthetic-a'),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'synthetic-b');
insert into private.onboarding_requests (user_id, carepartner_account_id, patient_username, status, sent_at, linked_at) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'synthetic-a', 'linked', now(), now()),
  ('00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-0000000000c1', 'synthetic-c', 'request_sent', now(), null);
update public.sync_state set status = 'ok' where user_id = '00000000-0000-4000-8000-00000000000a';
insert into public.glucose_readings (user_id, ts, mg_dl)
values ('00000000-0000-4000-8000-00000000000a', now() - interval '1 hour', 120);

-- Anonymous callers cannot run it.
set local role anon;
select throws_ok($$select public.disconnect_my_carelink()$$, '42501', null, 'anon cannot disconnect');
reset role;

-- MCP (OAuth client) tokens cannot run it: web only.
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated","client_id":"some-client"}';
select throws_ok($$select public.disconnect_my_carelink()$$, '42501', 'web_only', 'OAuth client -> web_only');
reset role;

-- A disconnects.
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select lives_ok($$select public.disconnect_my_carelink()$$, 'A disconnects');
select is((public.my_onboarding_status())->>'status', 'none', 'A now has nothing in progress');
select is((select status from public.sync_state), 'revoked', 'A sync_state is revoked');
select is((select count(*)::int from public.glucose_readings), 1, 'A keeps synced data');
reset role;

select is((select count(*)::int from private.user_source_links where user_id = '00000000-0000-4000-8000-00000000000a'),
          0, 'A link deleted');
select is((select count(*)::int from private.onboarding_requests where user_id = '00000000-0000-4000-8000-00000000000a'),
          0, 'A onboarding row deleted');
select is((select count(*)::int from private.pending_unfollows where lower(patient_username) = 'synthetic-a'),
          1, 'unfollow queued for A');
select is((select count(*)::int from private.user_source_links where user_id = '00000000-0000-4000-8000-00000000000b'),
          1, 'B link untouched');
select is((select count(*)::int from private.source_credentials where id = '00000000-0000-4000-8000-0000000000d1'),
          1, 'pool credential kept');

-- A can request again with the same username.
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select is((public.request_carelink_link('synthetic-a'))->>'status', 'queued', 'A can link again');
reset role;

-- C withdraws a request already sent: unfollow queued, row deleted.
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000c","role":"authenticated"}';
select public.disconnect_my_carelink();
reset role;
select is((select count(*)::int from private.onboarding_requests where user_id = '00000000-0000-4000-8000-00000000000c'),
          0, 'C sent request deleted');
select is((select count(*)::int from private.pending_unfollows
            where lower(patient_username) = 'synthetic-c'
              and credential_id = '00000000-0000-4000-8000-0000000000d1'),
          1, 'unfollow queued for C on the pool credential');

select * from finish();
rollback;
