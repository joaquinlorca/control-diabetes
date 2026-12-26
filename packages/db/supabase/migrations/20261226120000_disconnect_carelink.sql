-- disconnect_my_carelink(): the user stops the CareLink connection from
-- "Mi cuenta" without deleting their account (ADR-0026).
--
-- * Deletes the active link and any onboarding request (also one already sent,
--   which cancel_my_onboarding refuses).
-- * Queues an unfollow for the pool account (link, or a request already sent
--   that the patient may still approve), like delete_my_account.
-- * A per-user credential (kind 'user_token') is deleted with its link: the
--   tokens are of no use without it.
-- * sync_state goes to 'revoked'; a new link sets it back to 'pending'.
-- * Data already synced is kept (retention policy, ADR-0009). Deleting it is
--   what delete_my_account is for.
--
-- The username is an identifier: never returned, never logged.

create or replace function public.disconnect_my_carelink()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.current_user_id();
  v_user_creds uuid[];
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if app.is_oauth_client() then
    raise exception 'web_only' using errcode = '42501';
  end if;

  insert into private.pending_unfollows (credential_id, patient_username)
    select l.credential_id, l.patient_username
      from private.user_source_links l
      join private.source_credentials c on c.id = l.credential_id
     where l.user_id = v_uid and c.kind = 'carepartner_pool';
  insert into private.pending_unfollows (credential_id, patient_username)
    select (select c.id from private.source_credentials c
             where c.carepartner_account_id = r.carepartner_account_id and c.kind = 'carepartner_pool'),
           r.patient_username
      from private.onboarding_requests r
     where r.user_id = v_uid and r.status = 'request_sent';

  select coalesce(array_agg(l.credential_id), '{}') into v_user_creds
    from private.user_source_links l
    join private.source_credentials c on c.id = l.credential_id
   where l.user_id = v_uid and c.kind = 'user_token';

  delete from private.user_source_links l where l.user_id = v_uid;
  delete from private.onboarding_requests r where r.user_id = v_uid;
  delete from private.source_credentials c
   where c.id = any(v_user_creds)
     and not exists (select 1 from private.user_source_links l where l.credential_id = c.id);

  update public.sync_state set status = 'revoked' where user_id = v_uid;
end
$$;
revoke all on function public.disconnect_my_carelink() from public, anon;
grant execute on function public.disconnect_my_carelink() to authenticated;
