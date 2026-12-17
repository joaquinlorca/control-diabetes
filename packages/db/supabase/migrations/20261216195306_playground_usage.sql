-- Public MCP demo (ADR-0022): daily question counters for /probar.
--
-- apps/mcp only has the publishable key (no service role, ADR-0016), so
-- visitors count their questions through this RPC. The table stores a salted,
-- daily-rotating hash of the IP (computed in apps/mcp), never the IP itself,
-- and rows older than yesterday are deleted on every call.
-- The limits live here, not in the arguments: callers cannot raise them.

create table private.playground_usage (
  bucket text not null check (bucket = 'global' or bucket ~ '^ip:[0-9a-f]{64}$'),
  day    date not null,
  count  integer not null check (count >= 0),
  primary key (bucket, day)
);
comment on table private.playground_usage is
  'Public demo counters (ADR-0022): salted daily IP hashes and a global total. No IPs, no content. Kept 2 days.';

alter table private.playground_usage enable row level security;
-- Weekly backup (ADR-0018): same read policy as every other table.
grant select on private.playground_usage to backup_reader;
create policy playground_usage_backup_read on private.playground_usage
  for select to backup_reader using (true);

-- ---------------------------------------------------------------------------
-- playground_take(p_ip_hash): counts one question for this IP hash and the
-- global total, atomically. Returns {allowed, reason, remaining}:
--   reason = 'ip'     -> this IP used its 10 questions today (UTC);
--   reason = 'global' -> the demo used its 200 questions today.
-- A refused question is not counted.
-- ---------------------------------------------------------------------------
create or replace function public.playground_take(p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_ip_limit     constant integer := 10;
  c_global_limit constant integer := 200;
  v_day date := (now() at time zone 'utc')::date;
  v_ip  integer;
  v_all integer;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid ip hash' using errcode = '22023';
  end if;

  delete from private.playground_usage where day < v_day - 1;

  insert into private.playground_usage as u (bucket, day, count)
    values ('ip:' || p_ip_hash, v_day, 1)
    on conflict (bucket, day) do update set count = u.count + 1 where u.count < c_ip_limit
    returning u.count into v_ip;
  if v_ip is null then
    return jsonb_build_object('allowed', false, 'reason', 'ip', 'remaining', 0);
  end if;

  insert into private.playground_usage as u (bucket, day, count)
    values ('global', v_day, 1)
    on conflict (bucket, day) do update set count = u.count + 1 where u.count < c_global_limit
    returning u.count into v_all;
  if v_all is null then
    -- Give the IP its question back: nothing was answered.
    update private.playground_usage set count = count - 1
      where bucket = 'ip:' || p_ip_hash and day = v_day;
    return jsonb_build_object('allowed', false, 'reason', 'global', 'remaining', c_ip_limit - v_ip + 1);
  end if;

  return jsonb_build_object('allowed', true, 'reason', null, 'remaining', c_ip_limit - v_ip);
end
$$;
revoke all on function public.playground_take(text) from public;
grant execute on function public.playground_take(text) to anon, authenticated;
