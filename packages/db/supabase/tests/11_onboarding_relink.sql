-- A 'linked' onboarding row whose link is no longer active must not block a
-- new request (ADR-0025). Synthetic users, accounts and usernames only.
begin;
select plan(6);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated');
insert into public.consent_records (user_id, version) values ('00000000-0000-4000-8000-00000000000a', '2026-12-v2');
insert into private.carepartner_accounts (id, label, display_name)
values ('00000000-0000-4000-8000-0000000000c1', 'cp-01', 'Glico 01');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d1', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c1',
        '\x00', '\x000000000000000000000000', '\x00', 1);
insert into private.user_source_links (user_id, credential_id, patient_username)
values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'synthetic-a');
insert into private.onboarding_requests (user_id, carepartner_account_id, patient_username, status, sent_at, linked_at)
values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'synthetic-a',
        'linked', now() - interval '2 days', now() - interval '1 day');

-- Active link: linked, and a new request is refused.
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select is((public.my_onboarding_status())->>'status', 'linked', 'active link -> linked');
select throws_ok($$select public.request_carelink_link('synthetic-a')$$, 'P0001', 'already_linked',
                 'active link -> already_linked');
reset role;

-- The link is revoked: the old 'linked' row no longer counts.
update private.user_source_links set status = 'revoked' where user_id = '00000000-0000-4000-8000-00000000000a';
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select is((public.my_onboarding_status())->>'status', 'none', 'linked row without an active link -> none');
select is((public.request_carelink_link('synthetic-b'))->>'status', 'queued',
          'linked row without an active link is replaced by a new request');
select is((public.my_onboarding_status())->>'status', 'queued', 'new request is visible');
reset role;
select is((select status from private.onboarding_requests where user_id = '00000000-0000-4000-8000-00000000000a'),
          'queued', 'a single row, now queued');

select * from finish();
rollback;
