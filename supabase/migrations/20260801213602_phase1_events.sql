-- Momentum Phase 1, migration 5: event logging and object bookkeeping.
-- world_events stays closed to direct client inserts; log_world_event is the
-- sanctioned server-route path (spec section 8, point 5), running as definer
-- but always attributing the authenticated caller as actor_user.
set search_path = public, extensions;

create or replace function touch_objects_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger objects_touch_updated_at
  before update on objects
  for each row execute function touch_objects_updated_at();

create or replace function log_world_event(
  p_world uuid,
  p_type text,
  p_payload jsonb default '{}'::jsonb,
  p_agent text default null
) returns bigint
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_id bigint;
begin
  if v_user is null then
    raise exception 'sign in before logging events';
  end if;
  if not has_right(v_user, p_world, null, 'enter') then
    raise exception 'no right to log events in this world';
  end if;
  insert into world_events (world_id, actor_user, actor_agent, type, payload)
  values (p_world, v_user, nullif(p_agent, ''), p_type, p_payload)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function touch_objects_updated_at() from public, anon, authenticated;
revoke execute on function log_world_event(uuid, text, jsonb, text) from public, anon;
grant execute on function log_world_event(uuid, text, jsonb, text) to authenticated;
