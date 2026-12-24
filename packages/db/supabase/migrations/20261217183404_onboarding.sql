-- Automated CareLink onboarding (ADR-0025).
--
-- A signed-in user (web only) types their CareLink username. The database
-- assigns a service Care Partner account from the pool with free capacity and
-- queues the request; the worker (carelink_worker) sends the follow request,
-- discovers the patient's approval and creates the user_source_links row.
-- The username is an identifier: never logged, never returned by any RPC.
-- Comparisons always use lower(btrim(...)).

-- ---------------------------------------------------------------------------
-- Pool accounts: public alias, capacity, discovery cadence, new status.
-- ---------------------------------------------------------------------------
alter table private.carepartner_accounts
  add column display_name      text not null default 'Glico' check (char_length(display_name) between 1 and 64),
  add column capacity          integer not null default 5 check (capacity between 1 and 5),
  add column last_discovery_at timestamptz;
comment on column private.carepartner_accounts.display_name is
  'Name the patient sees in MiniMed Mobile when approving the request (e.g. "Glico 01"). Not an identifier of the patient.';
comment on column private.carepartner_accounts.capacity is
  'Max patients per Care Partner account (CareLink allows 5). Counts active links plus queued/request_sent onboardings.';

alter table private.carepartner_accounts drop constraint carepartner_accounts_status_check;
alter table private.carepartner_accounts add constraint carepartner_accounts_status_check
  check (status in ('active', 'needs_relogin', 'relogin_expected', 'disabled'));

-- ---------------------------------------------------------------------------
-- Onboarding requests: one row per user.
-- ---------------------------------------------------------------------------
create table private.onboarding_requests (
  user_id                uuid primary key references auth.users (id) on delete cascade,
  carepartner_account_id uuid references private.carepartner_accounts (id) on delete set null,
  patient_username       text not null check (char_length(patient_username) between 3 and 64),
  status                 text not null check (status in ('queued', 'no_capacity', 'request_sent', 'linked', 'expired')),
  requested_at           timestamptz not null default now(),
  sent_at                timestamptz,
  linked_at              timestamptz,
  updated_at             timestamptz not null default now()
);
comment on table private.onboarding_requests is
  'Automated CareLink onboarding (ADR-0025). patient_username is an identifier: never logged, never returned by RPCs.';
create unique index onboarding_requests_pending_username_idx
  on private.onboarding_requests (lower(btrim(patient_username)))
  where status in ('queued', 'no_capacity', 'request_sent');
create index onboarding_requests_account_idx
  on private.onboarding_requests (carepartner_account_id)
  where status in ('queued', 'request_sent');
create trigger onboarding_requests_touch before update on private.onboarding_requests
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Admin notices: at most one per kind every 24 h (rate limit kept by the worker).
-- ---------------------------------------------------------------------------
create table private.ops_alerts (
  kind         text primary key check (kind ~ '^[a-z0-9_]{1,64}$'),
  last_sent_at timestamptz
);
comment on table private.ops_alerts is 'Last time each kind of admin notice was sent (ADR-0025). No user data.';

-- ---------------------------------------------------------------------------
-- Grants and RLS (ADR-0016, ADR-0018). The user only goes through the RPCs.
-- ---------------------------------------------------------------------------
revoke all on private.onboarding_requests, private.ops_alerts from public, anon, authenticated, carelink_worker;
grant select, update on private.onboarding_requests to carelink_worker;
grant select, insert, update on private.ops_alerts to carelink_worker;
grant select on private.onboarding_requests, private.ops_alerts to backup_reader;

alter table private.onboarding_requests enable row level security;
alter table private.ops_alerts          enable row level security;

create policy onboarding_requests_worker_select on private.onboarding_requests
  for select to carelink_worker using (true);
create policy onboarding_requests_worker_update on private.onboarding_requests
  for update to carelink_worker using (true) with check (true);
create policy onboarding_requests_backup_read on private.onboarding_requests
  for select to backup_reader using (true);

create policy ops_alerts_worker_select on private.ops_alerts
  for select to carelink_worker using (true);
create policy ops_alerts_worker_insert on private.ops_alerts
  for insert to carelink_worker with check (true);
create policy ops_alerts_worker_update on private.ops_alerts
  for update to carelink_worker using (true) with check (true);
create policy ops_alerts_backup_read on private.ops_alerts
  for select to backup_reader using (true);

-- ---------------------------------------------------------------------------
-- Consent text that mentions the automated follow request.
-- ---------------------------------------------------------------------------
insert into public.consent_versions (version, summary) values
  ('2026-12-v2', 'Tratamiento de datos de salud de CareLink para análisis personal (Ley 21.719), incluida la solicitud de seguimiento que envía una cuenta de servicio de Glico. Solo lectura sobre la bomba; no recomienda dosis; no es un sistema de alertas.');

-- ---------------------------------------------------------------------------
-- account_free_slots(p_account): capacity - active links - pending onboardings.
-- ---------------------------------------------------------------------------
create or replace function private.account_free_slots(p_account uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select a.capacity
       - (select count(*)::int
            from private.user_source_links l
            join private.source_credentials c on c.id = l.credential_id
           where c.carepartner_account_id = a.id and l.status = 'active')
       - (select count(*)::int
            from private.onboarding_requests r
           where r.carepartner_account_id = a.id and r.status in ('queued', 'request_sent'))
  from private.carepartner_accounts a
  where a.id = p_account
$$;
revoke all on function private.account_free_slots(uuid) from public, anon, authenticated;
grant execute on function private.account_free_slots(uuid) to carelink_worker;

-- ---------------------------------------------------------------------------
-- request_carelink_link(p_username): web only. Returns {status, display_name}.
-- Errors are raised with errcode P0001 and the error code as the message.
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
  if v_existing = 'request_sent' then
    raise exception 'request_in_progress' using errcode = 'P0001';
  elsif v_existing = 'linked' then
    raise exception 'already_linked' using errcode = 'P0001';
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

  -- queued / no_capacity / expired: replaced (frees its slot before counting).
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
-- my_onboarding_status(): web only. Never returns the username or any id.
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

  if v_req.user_id is null then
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

-- ---------------------------------------------------------------------------
-- cancel_my_onboarding(): web only. A sent request cannot be withdrawn here
-- (the admin unfollows in CareLink); delete the account for that.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_my_onboarding()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.current_user_id();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if app.is_oauth_client() then
    raise exception 'web_only' using errcode = '42501';
  end if;
  delete from private.onboarding_requests r
   where r.user_id = v_uid and r.status in ('queued', 'no_capacity', 'expired');
end
$$;
revoke all on function public.cancel_my_onboarding() from public, anon;
grant execute on function public.cancel_my_onboarding() to authenticated;

-- ---------------------------------------------------------------------------
-- delete_my_account(): also queues an unfollow for a request already sent
-- (the patient may approve it after the account is gone).
-- ---------------------------------------------------------------------------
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
  insert into private.pending_unfollows (credential_id, patient_username)
    select (select c.id from private.source_credentials c
             where c.carepartner_account_id = r.carepartner_account_id and c.kind = 'carepartner_pool'),
           r.patient_username
      from private.onboarding_requests r
     where r.user_id = v_uid and r.status = 'request_sent';
  delete from auth.users where id = v_uid;
end
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
