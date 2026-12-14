-- MCP activity + on-demand sync (ADR-0004, ADR-0019). Synthetic users only.
begin;
select plan(16);

insert into auth.users (id, email, aud, role)
values ('00000000-0000-4000-8000-00000000000a', 'a@example.test', 'authenticated', 'authenticated'),
       ('00000000-0000-4000-8000-00000000000b', 'b@example.test', 'authenticated', 'authenticated');
insert into private.carepartner_accounts (id, label) values ('00000000-0000-4000-8000-0000000000c1', 'cp-01');
insert into private.source_credentials (id, kind, carepartner_account_id, ciphertext, nonce, wrapped_dek, kek_version)
values ('00000000-0000-4000-8000-0000000000d1', 'carepartner_pool', '00000000-0000-4000-8000-0000000000c1',
        '\x00', '\x000000000000000000000000', '\x00', 1);
insert into private.user_source_links (user_id, credential_id, patient_username)
values ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'synthetic-a');

-- A synced 10 minutes ago in the background: not due by cadence.
update public.sync_state set status = 'ok', last_attempt_at = now() - interval '10 minutes',
                             last_synced_at = now() - interval '10 minutes';
select is((select count(*)::int from private.due_links()), 0, 'background user synced 10 min ago is not due');

select ok(not has_function_privilege('anon', 'public.mcp_touch(boolean)', 'execute'), 'anon cannot call mcp_touch');
select ok(has_function_privilege('authenticated', 'public.mcp_touch(boolean)', 'execute'), 'authenticated can call mcp_touch');

-- As user A
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';

select is((public.mcp_touch(false))->>'requested', 'false', 'plain touch does not request a sync');
select is((public.mcp_touch(true))->>'requested', 'true', 'first sync request is accepted');
select is((public.mcp_touch(true))->>'requested', 'false', 'a second request within 2 min is rate-limited');

select throws_ok(
  $$update public.sync_state set sync_requested_at = now() - interval '1 hour'$$,
  '42501', null, 'users cannot write sync_state directly');

reset role;

select isnt((select last_seen_at from public.sync_state where user_id = '00000000-0000-4000-8000-00000000000a'),
            null, 'A last_seen_at recorded');
select is((select last_seen_at from public.sync_state where user_id = '00000000-0000-4000-8000-00000000000b'),
          null, 'B untouched by A');
select is((select sync_requested_at from public.sync_state where user_id = '00000000-0000-4000-8000-00000000000b'),
          null, 'B sync not requested by A');
select is((select count(*)::int from private.due_links()), 1, 'requested sync makes A due before its cadence');

-- After the worker attempts again, the request is satisfied.
update public.sync_state set last_attempt_at = now() + interval '1 second'
  where user_id = '00000000-0000-4000-8000-00000000000a';
select is((select count(*)::int from private.due_links()), 0, 'request satisfied by the next attempt');

-- Links that need a new CareLink login are never forced.
update public.sync_state set status = 'needs_relogin', sync_requested_at = null
  where user_id = '00000000-0000-4000-8000-00000000000a';
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
select is((public.mcp_touch(true))->>'requested', 'false', 'needs_relogin is never forced');
reset role;

-- OAuth-client tokens (connector) can read and touch, but never delete the
-- account or record consent on the user's behalf.
set local role authenticated;
set local request.jwt.claims to '{"sub":"00000000-0000-4000-8000-00000000000b","role":"authenticated","client_id":"synthetic-client"}';
select throws_ok($$select public.delete_my_account()$$, '42501', null, 'OAuth client cannot delete the account');
select throws_ok($$select public.record_consent('2026-12-v1')$$, '42501', null, 'OAuth client cannot record consent');
select is((public.mcp_touch(false))->>'requested', 'false', 'OAuth client can record activity');
reset role;

select * from finish();
rollback;
