-- Stage 2 — MCP activity and on-demand sync (ADR-0004, ADR-0019).
--
-- apps/mcp only holds the user's JWT. It records activity and asks for a fresh
-- sync through this RPC; the database (which already has the worker URL and
-- HMAC secret in Vault) wakes the worker. No worker secret ever reaches apps/mcp.

alter table public.sync_state add column sync_requested_at timestamptz;
comment on column public.sync_state.sync_requested_at is
  'Last on-demand sync request from apps/mcp (ADR-0019). Set only by public.mcp_touch().';

-- ---------------------------------------------------------------------------
-- due_links(): same as Stage 1, plus "a sync was requested after the last attempt".
-- ---------------------------------------------------------------------------
create or replace function private.due_links(p_now timestamptz default now())
returns table (user_id uuid, credential_id uuid, carepartner_account_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select l.user_id, l.credential_id, c.carepartner_account_id
  from private.user_source_links l
  join private.source_credentials c on c.id = l.credential_id
  join private.carepartner_accounts a on a.id = c.carepartner_account_id
  join public.sync_state s on s.user_id = l.user_id
  where l.status = 'active'
    and c.status = 'active'
    and a.status = 'active'
    and s.status not in ('needs_relogin', 'revoked', 'paused')
    and (a.locked_until is null or a.locked_until < p_now)
    and (
      s.last_attempt_at is null
      or s.last_attempt_at <= p_now + interval '30 seconds' - case
           when s.last_seen_at > p_now - interval '20 minutes' then interval '5 minutes'
           else interval '30 minutes'
         end
      or s.sync_requested_at > s.last_attempt_at
    )
$$;
revoke all on function private.due_links(timestamptz) from public, anon, authenticated;
grant execute on function private.due_links(timestamptz) to carelink_worker;

-- ---------------------------------------------------------------------------
-- mcp_touch(p_request_sync): called by apps/mcp on every tool call.
--   * always: last_seen_at = now() (adaptive cadence, ADR-0004);
--   * if p_request_sync: mark the caller's link as due and wake the worker,
--     at most once every 2 minutes per user and never for links that need a
--     new login or are paused/revoked.
-- Returns only sync metadata, never clinical data.
-- ---------------------------------------------------------------------------
create or replace function public.mcp_touch(p_request_sync boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := app.current_user_id();
  v_state     public.sync_state%rowtype;
  v_requested boolean := false;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  update public.sync_state set last_seen_at = now()
    where user_id = v_uid
    returning * into v_state;
  if not found then
    return jsonb_build_object('requested', false, 'status', 'unknown', 'last_synced_at', null);
  end if;

  if p_request_sync
     and v_state.status not in ('needs_relogin', 'revoked', 'paused')
     and (v_state.sync_requested_at is null or v_state.sync_requested_at < now() - interval '2 minutes')
     and exists (select 1 from private.user_source_links l where l.user_id = v_uid and l.status = 'active')
  then
    update public.sync_state set sync_requested_at = now() where user_id = v_uid;
    -- pg_net sends the request after this transaction commits, so the worker
    -- already sees sync_requested_at when it asks due_links().
    perform private.trigger_sync();
    v_requested := true;
  end if;

  return jsonb_build_object(
    'requested', v_requested,
    'status', v_state.status,
    'last_synced_at', v_state.last_synced_at
  );
end
$$;
revoke all on function public.mcp_touch(boolean) from public, anon;
grant execute on function public.mcp_touch(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- OAuth-client tokens (ADR-0006 update, ADR-0019).
-- Supabase OAuth access tokens carry `client_id` and otherwise have the same
-- rights as a browser session. A connector (Claude) must never delete the
-- account or accept consent on the user's behalf: both stay web-only.
-- ---------------------------------------------------------------------------
create or replace function app.is_oauth_client()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id', '') <> ''
$$;
revoke all on function app.is_oauth_client() from public;
grant execute on function app.is_oauth_client() to authenticated;

create or replace function public.record_consent(p_version text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.current_user_id();
  v_at  timestamptz;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if app.is_oauth_client() then
    raise exception 'consent is recorded on the web only' using errcode = '42501';
  end if;
  if not exists (select 1 from public.consent_versions where version = p_version) then
    raise exception 'unknown consent version' using errcode = '22023';
  end if;
  insert into public.consent_records (user_id, version) values (v_uid, p_version)
  returning accepted_at into v_at;
  return v_at;
end
$$;
revoke all on function public.record_consent(text) from public, anon;
grant execute on function public.record_consent(text) to authenticated;

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.current_user_id();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if app.is_oauth_client() then
    raise exception 'account deletion is web-only' using errcode = '42501';
  end if;
  insert into private.pending_unfollows (credential_id, patient_username)
    select credential_id, patient_username from private.user_source_links where user_id = v_uid;
  delete from auth.users where id = v_uid;
end
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
