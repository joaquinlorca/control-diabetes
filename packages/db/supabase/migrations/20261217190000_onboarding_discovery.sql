-- Onboarding discovery (ADR-0025).
--
-- The worker polls /links/patients of a pool account only while it has a
-- request_sent onboarding, at most once every 10 minutes per account.
-- trigger_sync wakes the worker for due links OR due discovery.
-- Also: a 'linked' onboarding row stops blocking once its link is not active.

-- ---------------------------------------------------------------------------
-- discovery_due_accounts(p_now): active accounts with an active credential,
-- at least one request_sent onboarding and no discovery in the last 10 min.
-- ---------------------------------------------------------------------------
create or replace function private.discovery_due_accounts(p_now timestamptz default now())
returns table (carepartner_account_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from private.carepartner_accounts a
  where a.status = 'active'
    and (a.last_discovery_at is null or a.last_discovery_at < p_now - interval '10 minutes')
    and (a.locked_until is null or a.locked_until < p_now)
    and exists (select 1 from private.source_credentials c
                 where c.carepartner_account_id = a.id and c.status = 'active')
    and exists (select 1 from private.onboarding_requests r
                 where r.carepartner_account_id = a.id and r.status = 'request_sent')
$$;
revoke all on function private.discovery_due_accounts(timestamptz) from public, anon, authenticated;
grant execute on function private.discovery_due_accounts(timestamptz) to carelink_worker;

-- ---------------------------------------------------------------------------
-- trigger_sync(): wake the worker if a link OR a discovery is due.
-- ---------------------------------------------------------------------------
create or replace function private.trigger_sync()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
  v_body   jsonb := jsonb_build_object('reason', 'cron');
  v_t      bigint := extract(epoch from now())::bigint;
begin
  if not exists (select 1 from private.due_links())
     and not exists (select 1 from private.discovery_due_accounts()) then
    return null;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'worker_sync_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'sync_hmac_secret';
  if v_url is null or v_secret is null then
    raise warning 'trigger_sync: worker_sync_url or sync_hmac_secret missing in Vault';
    return null;
  end if;
  -- pg_net sends body::text; sign exactly that text.
  return net.http_post(
    url := v_url,
    body := v_body,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Signature', private.sign_sync_body(v_body::text, v_t, v_secret)
    ),
    timeout_milliseconds := 60000
  );
end
$$;
revoke all on function private.trigger_sync() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- request_carelink_link: a stale 'linked' row (link no longer active) no
-- longer blocks a new request.
-- ---------------------------------------------------------------------------
create or replace function public.request_carelink_link(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_current_consent constant text := '2026-12-v2';
  v_uid      uuid := app.current_user_id();
  v_username text := btrim(coalesce(p_username, ''));
  v_norm     text;
  v_consent  text;
  v_existing text;
  v_account  uuid;
  v_display  text;
  v_status   text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if app.is_oauth_client() then
    raise exception 'web_only' using errcode = '42501';
  end if;

  select r.version into v_consent
    from public.consent_records r
   where r.user_id = v_uid
   order by r.accepted_at desc, r.id desc
   limit 1;
  if v_consent is distinct from c_current_consent then
    raise exception 'consent_required' using errcode = 'P0001';
  end if;

  if position('@' in v_username) > 0 then
    raise exception 'looks_like_email' using errcode = 'P0001';
  end if;
  if v_username !~ '^[A-Za-z0-9._-]{3,64}$' then
    raise exception 'invalid_username' using errcode = 'P0001';
  end if;
  v_norm := lower(v_username);

  if exists (select 1 from private.user_source_links l where l.user_id = v_uid and l.status = 'active') then
    raise exception 'already_linked' using errcode = 'P0001';
  end if;

  select r.status into v_existing from private.onboarding_requests r where r.user_id = v_uid for update;
  -- A 'linked' row only blocks while its link is active, and that case already
  -- raised already_linked above: here it is stale and replaced like 'expired'.
  if v_existing = 'request_sent' then
    raise exception 'request_in_progress' using errcode = 'P0001';
  end if;

  -- Serialize allocations: lock every eligible account before counting slots,
  -- so two concurrent requests never take the same last slot.
  perform 1 from private.carepartner_accounts a
    where a.status = 'active' and a.country = 'CL'
    order by a.id
    for update;

  if exists (select 1 from private.onboarding_requests r
              where r.user_id <> v_uid
                and r.status in ('queued', 'no_capacity', 'request_sent')
                and lower(btrim(r.patient_username)) = v_norm)
     or exists (select 1 from private.user_source_links l
                 where l.user_id <> v_uid
                   and l.status = 'active'
                   and lower(btrim(l.patient_username)) = v_norm)
  then
    raise exception 'username_taken' using errcode = 'P0001';
  end if;

  -- queued / no_capacity / expired / stale linked: replaced (frees its slot before counting).
  delete from private.onboarding_requests r where r.user_id = v_uid;

  select a.id, a.display_name into v_account, v_display
    from private.carepartner_accounts a
   where a.status = 'active' and a.country = 'CL'
     and private.account_free_slots(a.id) > 0
   order by private.account_free_slots(a.id) desc, a.label
   limit 1;

  v_status := case when v_account is null then 'no_capacity' else 'queued' end;

  begin
    insert into private.onboarding_requests (user_id, carepartner_account_id, patient_username, status)
    values (v_uid, v_account, v_username, v_status);
  exception when unique_violation then
    raise exception 'username_taken' using errcode = 'P0001';
  end;

  return jsonb_build_object('status', v_status, 'display_name', v_display);
end
$$;
revoke all on function public.request_carelink_link(text) from public, anon;
grant execute on function public.request_carelink_link(text) to authenticated;

-- ---------------------------------------------------------------------------
-- my_onboarding_status: 'linked' only while an active link exists; a stale
-- 'linked' row reports 'none'.
-- ---------------------------------------------------------------------------
create or replace function public.my_onboarding_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := app.current_user_id();
  v_req  private.onboarding_requests%rowtype;
  v_link record;
  v_linked boolean;
  v_display text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if app.is_oauth_client() then
    raise exception 'web_only' using errcode = '42501';
  end if;

  select * into v_req from private.onboarding_requests r where r.user_id = v_uid;

  select l.linked_at, a.display_name into v_link
    from private.user_source_links l
    join private.source_credentials c on c.id = l.credential_id
    left join private.carepartner_accounts a on a.id = c.carepartner_account_id
   where l.user_id = v_uid and l.status = 'active';
  v_linked := found;

  if v_linked then
    return jsonb_build_object(
      'status', 'linked',
      'display_name', v_link.display_name,
      'requested_at', v_req.requested_at,
      'sent_at', v_req.sent_at,
      'linked_at', coalesce(v_req.linked_at, v_link.linked_at));
  end if;

  -- No row, or a 'linked' row whose link is no longer active: nothing in progress.
  if v_req.user_id is null or v_req.status = 'linked' then
    return jsonb_build_object('status', 'none', 'display_name', null,
                              'requested_at', null, 'sent_at', null, 'linked_at', null);
  end if;

  select a.display_name into v_display from private.carepartner_accounts a where a.id = v_req.carepartner_account_id;
  return jsonb_build_object(
    'status', v_req.status,
    'display_name', v_display,
    'requested_at', v_req.requested_at,
    'sent_at', v_req.sent_at,
    'linked_at', v_req.linked_at);
end
$$;
revoke all on function public.my_onboarding_status() from public, anon;
grant execute on function public.my_onboarding_status() to authenticated;
