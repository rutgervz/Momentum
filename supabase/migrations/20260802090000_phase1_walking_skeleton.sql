-- Momentum Phase 1, migration 1: the walking skeleton's database legs.
-- Object paths are maintained by trigger, world entry into open worlds is
-- self-service, and world_events gains its one controlled write path.
set search_path = public, extensions;

-- objects.path is the materialized ltree path of hyphenless object ids.
-- The database owns it: clients and the agent never send paths, so a path can
-- never disagree with parent_id.
create or replace function set_object_path()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
declare
  parent_path ltree;
  parent_world uuid;
  label text := replace(new.id::text, '-', '');
begin
  if new.parent_id is null then
    new.path := text2ltree(label);
  else
    select path, world_id into parent_path, parent_world
    from objects where id = new.parent_id;
    if parent_path is null then
      raise exception 'parent object % does not exist', new.parent_id;
    end if;
    if parent_world <> new.world_id then
      raise exception 'parent object belongs to a different world';
    end if;
    new.path := parent_path || text2ltree(label);
  end if;
  return new;
end;
$$;

create trigger objects_set_path
  before insert on objects
  for each row execute function set_object_path();

-- Reparenting would require rewriting a whole subtree of paths; Phase 1 does
-- not need it, so it is refused rather than silently corrupting paths.
create or replace function forbid_object_reparent()
returns trigger
language plpgsql
as $$
begin
  if new.parent_id is distinct from old.parent_id then
    raise exception 'reparenting objects is not supported yet';
  end if;
  new.path := old.path;
  new.updated_at := now();
  return new;
end;
$$;

create trigger objects_touch_and_guard
  before update on objects
  for each row execute function forbid_object_reparent();

-- world_events stays append-only with no direct insert policy. This function
-- is the single write path for server routes: it pins actor_user to the
-- caller's own identity (attribution cannot be forged) and requires Enter on
-- the world. actor_agent carries 'claude' or 'soul:<id>'; null = direct human.
create or replace function log_world_event(
  p_world uuid, p_type text, p_payload jsonb default '{}'::jsonb, p_agent text default null
) returns bigint
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  event_id bigint;
begin
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  if not has_right(auth.uid(), p_world, null, 'enter') then
    raise exception 'no enter right on this world';
  end if;
  insert into world_events (world_id, actor_user, actor_agent, type, payload)
  values (p_world, auth.uid(), p_agent, p_type, coalesce(p_payload, '{}'::jsonb))
  returning id into event_id;
  return event_id;
end;
$$;

grant execute on function log_world_event(uuid, text, jsonb, text) to authenticated;

-- Entry policy 'open' means open: any signed-in person who arrives at a
-- non-private open world receives an Enter grant on first visit. The grant is
-- what RLS and the realtime policies check, so entry is one row, not a bypass.
-- 'invited' and 'request' return false and wait for Phase 3 flows.
create or replace function enter_world(p_world uuid)
returns boolean
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  w record;
begin
  if auth.uid() is null then
    return false;
  end if;
  if has_right(auth.uid(), p_world, null, 'enter') then
    return true;
  end if;
  select entry_policy, visibility into w from worlds where id = p_world;
  if w is null then
    return false;
  end if;
  if w.entry_policy = 'open' and w.visibility <> 'private' then
    insert into rights (world_id, subject_user, granted, granted_by)
    values (p_world, auth.uid(), 'enter', auth.uid());
    return true;
  end if;
  return false;
end;
$$;

grant execute on function enter_world(uuid) to authenticated;
