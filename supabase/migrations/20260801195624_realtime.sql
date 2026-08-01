-- Momentum Phase 0, migration 3: realtime broadcast (spec section 9).
-- World mutations reach clients through realtime.broadcast_changes into the private
-- channel world:{world_id}, authorized by RLS on realtime.messages via has_right.
-- postgres_changes is deliberately not used anywhere.
set search_path = public, extensions;

create or replace function broadcast_world_changes()
returns trigger
language plpgsql security definer
set search_path = public, extensions
as $$
begin
  perform realtime.broadcast_changes(
    'world:' || coalesce(new.world_id, old.world_id)::text,
    tg_op,
    tg_op,
    tg_table_name,
    tg_table_schema,
    new,
    old
  );
  return null;
end;
$$;

create trigger broadcast_objects_changes
  after insert or update or delete on objects
  for each row execute function broadcast_world_changes();

create trigger broadcast_world_events
  after insert on world_events
  for each row execute function broadcast_world_changes();

-- Topic parsing that never throws: anything that is not world:<uuid> yields null.
create or replace function world_id_from_topic(topic text)
returns uuid
language plpgsql immutable
as $$
begin
  if topic like 'world:%' then
    return substring(topic from 7)::uuid;
  end if;
  return null;
exception when others then
  return null;
end;
$$;

grant execute on function world_id_from_topic(text) to authenticated;

-- Receiving on a world channel (broadcast and presence) requires Enter on that world.
create policy "world members receive broadcasts"
  on realtime.messages for select to authenticated
  using (
    public.world_id_from_topic(realtime.topic()) is not null
    and (select public.has_right(
      auth.uid(),
      public.world_id_from_topic(realtime.topic()),
      null,
      'enter'
    ))
  );

-- Sending (presence tracking and transform broadcast) also requires Enter.
create policy "world members send broadcasts"
  on realtime.messages for insert to authenticated
  with check (
    public.world_id_from_topic(realtime.topic()) is not null
    and (select public.has_right(
      auth.uid(),
      public.world_id_from_topic(realtime.topic()),
      null,
      'enter'
    ))
  );
