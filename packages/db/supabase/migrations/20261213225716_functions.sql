-- Stage 1 — functions: new-user bootstrap, consent, account deletion,
-- sync scheduling (ADR-0004/0016), retention (ADR-0009).

-- ---------------------------------------------------------------------------
-- New auth user -> profile + sync_state
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict do nothing;
  insert into public.sync_state (user_id) values (new.id) on conflict do nothing;
  return new;
end
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- record_consent(version): append-only, versioned consent
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- delete_my_account(): "borrar mi cuenta y todos mis datos" (CLAUDE.md principle 6)
-- Deletes the auth user; every user table cascades. CareLink is read-only, so
-- unfollowing the patient is queued as a manual admin task.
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
  insert into private.pending_unfollows (credential_id, patient_username)
    select credential_id, patient_username from private.user_source_links where user_id = v_uid;
  delete from auth.users where id = v_uid;
end
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------------
-- due_links(): which links must sync now (ADR-0004, single implementation)
--   active user (MCP call in the last 20 min) -> every 5 min, else every 30 min;
--   30 s slack so a sync that ended 4m45s ago counts at the next 5-min tick.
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
    )
$$;
revoke all on function private.due_links(timestamptz) from public, anon, authenticated;
grant execute on function private.due_links(timestamptz) to carelink_worker;

-- ---------------------------------------------------------------------------
-- trigger_sync(): called by pg_cron every 5 min. Only wakes the worker when
-- something is due. Fire-and-forget POST signed with HMAC (ADR-0002).
-- Secrets live in Vault: worker_sync_url, sync_hmac_secret.
-- ---------------------------------------------------------------------------
create or replace function private.sign_sync_body(p_body text, p_t bigint, p_secret text)
returns text
language sql
immutable
set search_path = ''
as $$
  select 't=' || p_t::text || ',v1=' || encode(extensions.hmac(p_t::text || '.' || p_body, p_secret, 'sha256'), 'hex')
$$;
revoke all on function private.sign_sync_body(text, bigint, text) from public, anon, authenticated;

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
  if not exists (select 1 from private.due_links()) then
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
-- run_retention(): daily (ADR-0009)
-- ---------------------------------------------------------------------------
create or replace function private.run_retention(p_now timestamptz default now())
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.sync_runs where started_at < p_now - interval '30 days';

  -- Raw data older than 1 year: only days already compacted into daily_summaries.
  delete from public.glucose_readings g
    using public.profiles p
    where p.user_id = g.user_id
      and g.ts < p_now - interval '1 year'
      and exists (select 1 from public.daily_summaries d
                  where d.user_id = g.user_id and d.day = (g.ts at time zone p.timezone)::date);
  delete from public.insulin_events e
    using public.profiles p
    where p.user_id = e.user_id
      and e.ts < p_now - interval '1 year'
      and exists (select 1 from public.daily_summaries d
                  where d.user_id = e.user_id and d.day = (e.ts at time zone p.timezone)::date);
  delete from public.meal_markers m
    using public.profiles p
    where p.user_id = m.user_id
      and m.ts < p_now - interval '1 year'
      and exists (select 1 from public.daily_summaries d
                  where d.user_id = m.user_id and d.day = (m.ts at time zone p.timezone)::date);
  delete from public.device_events e
    using public.profiles p
    where p.user_id = e.user_id
      and e.ts < p_now - interval '1 year'
      and exists (select 1 from public.daily_summaries d
                  where d.user_id = e.user_id and d.day = (e.ts at time zone p.timezone)::date);

  -- Snapshots: 1 year, unconditionally (not needed for daily summaries).
  delete from public.pump_status_snapshots where captured_at < p_now - interval '1 year';
  delete from public.carelink_metric_snapshots where captured_at < p_now - interval '1 year';

  -- Annotations follow the same 1-year rule as raw events (ADR-0013).
  delete from public.context_tags where coalesce(end_at, start_at) < p_now - interval '1 year';
  delete from public.meal_annotations where ts < p_now - interval '1 year';

  -- pg_net response log: keep it short (may contain worker response bodies).
  delete from net._http_response where created < p_now - interval '1 day';
end
$$;
revoke all on function private.run_retention(timestamptz) from public, anon, authenticated;
