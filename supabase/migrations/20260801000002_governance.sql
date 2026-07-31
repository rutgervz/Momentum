-- Momentum Phase 0, migration 2: governance (spec section 8).
-- has_right is the single source of truth; every RLS policy calls it through a
-- scalar subselect (initplan form) so a statement pays one rights check, not one per row.
set search_path = public, extensions;

create or replace function has_right(
  p_user uuid, p_world uuid, p_object uuid, p_right right_t
) returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  with implied as (
    select case p_right
      when 'enter'   then array['enter','voice','shape','steward']::right_t[]
      when 'voice'   then array['voice','shape','steward']::right_t[]
      when 'shape'   then array['shape','steward']::right_t[]
      when 'steward' then array['steward']::right_t[]
    end as rs
  ),
  my_groups as (
    select group_id from group_members where user_id = p_user
  )
  select exists (
    select 1 from rights r, implied i
    where r.granted = any(i.rs)
      and (r.expires_at is null or r.expires_at > now())
      and (r.subject_user = p_user or r.subject_group in (select group_id from my_groups))
      and (
        r.world_id is null                                   -- node scope
        or (r.world_id = p_world and r.object_id is null)    -- world scope
        or (r.world_id = p_world and p_object is not null and exists (
              select 1 from objects o_target, objects o_scope
              where o_target.id = p_object and o_scope.id = r.object_id
                and o_target.path <@ o_scope.path            -- subtree cascade
        ))
      )
  );
$$;

-- World creation policy lives in one place (spec section 8, point 4).
-- open: anyone signed in. invited: needs a node-scope grant (Enter or higher).
-- approved: additionally needs this user flagged in node.settings.world_creation_approved.
create or replace function can_create_world(p_user uuid)
returns boolean
language sql stable security definer
set search_path = public, extensions
as $$
  select case (select creation_policy from node limit 1)
    when 'open'    then p_user is not null
    when 'invited' then has_right(p_user, null, null, 'enter')
    when 'approved' then has_right(p_user, null, null, 'enter')
      and exists (
        select 1 from node
        where settings->'world_creation_approved' ? p_user::text
      )
    else false
  end;
$$;

grant execute on function has_right(uuid, uuid, uuid, right_t) to authenticated;
grant execute on function can_create_world(uuid) to authenticated;

-- Profile on first login: auth.users insert creates the profiles row.
create or replace function handle_new_user()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  base_handle text;
  final_handle text;
  n int := 0;
begin
  base_handle := lower(regexp_replace(split_part(coalesce(new.email, new.id::text), '@', 1), '[^a-zA-Z0-9_]+', '_', 'g'));
  if base_handle is null or base_handle = '' then
    base_handle := 'wanderer';
  end if;
  final_handle := base_handle;
  while exists (select 1 from profiles where handle = final_handle) loop
    n := n + 1;
    final_handle := base_handle || '_' || n::text;
  end loop;
  insert into profiles (id, handle, display_name, avatar)
  values (
    new.id,
    final_handle,
    coalesce(
      new.raw_user_meta_data->>'full_name',
      new.raw_user_meta_data->>'name',
      split_part(coalesce(new.email, 'Wanderer'), '@', 1)
    ),
    case
      when new.raw_user_meta_data ? 'avatar_url'
        then jsonb_build_object('image_url', new.raw_user_meta_data->>'avatar_url')
      else '{}'::jsonb
    end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- A world's creator receives Steward in the same transaction (spec section 8, point 1),
-- and the birth is on the record.
create or replace function grant_creator_steward()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into rights (world_id, subject_user, granted, granted_by)
  values (new.id, new.created_by, 'steward', new.created_by);
  insert into world_events (world_id, actor_user, type, payload)
  values (new.id, new.created_by, 'world.created', jsonb_build_object('name', new.name, 'slug', new.slug));
  return new;
end;
$$;

create trigger on_world_created
  after insert on worlds
  for each row execute function grant_creator_steward();

-- Row level security on every table.
alter table profiles enable row level security;
alter table node enable row level security;
alter table groups enable row level security;
alter table group_members enable row level security;
alter table documents enable row level security;
alter table document_chunks enable row level security;
alter table worlds enable row level security;
alter table objects enable row level security;
alter table souls enable row level security;
alter table rights enable row level security;
alter table world_events enable row level security;
alter table rules enable row level security;
alter table conversations enable row level security;
alter table messages enable row level security;

-- profiles: display identity is shared within the node; each person owns their row.
create policy "profiles are readable by the signed in"
  on profiles for select to authenticated
  using (true);
create policy "people may repair their own profile"
  on profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy "people may update their own profile"
  on profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- node: everyone signed in can read the node; only node stewards may change it.
create policy "node is readable by the signed in"
  on node for select to authenticated
  using (true);
create policy "node stewards may update the node"
  on node for update to authenticated
  using ((select has_right(auth.uid(), null, null, 'steward')))
  with check ((select has_right(auth.uid(), null, null, 'steward')));

-- groups: transparent by default; creators manage their groups.
create policy "groups are readable by the signed in"
  on groups for select to authenticated
  using (true);
create policy "people may create groups"
  on groups for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy "group creators may remove their groups"
  on groups for delete to authenticated
  using (created_by = (select auth.uid()));

create policy "group membership is readable by the signed in"
  on group_members for select to authenticated
  using (true);
create policy "group creators may add members"
  on group_members for insert to authenticated
  with check (
    added_by = (select auth.uid())
    and (select g.created_by from groups g where g.id = group_id) = (select auth.uid())
  );
create policy "group creators may remove members, members may leave"
  on group_members for delete to authenticated
  using (
    user_id = (select auth.uid())
    or (select g.created_by from groups g where g.id = group_id) = (select auth.uid())
  );

-- documents: readable by their uploader; writes go through the ingest route (service role).
create policy "documents are readable by their uploader"
  on documents for select to authenticated
  using (created_by = (select auth.uid()));
create policy "document chunks follow their document"
  on document_chunks for select to authenticated
  using (exists (
    select 1 from documents d
    where d.id = document_id and d.created_by = (select auth.uid())
  ));

-- worlds (spec section 8, points 1 and 4). No delete policy: provenance is permanent.
create policy "worlds are readable when public or entered"
  on worlds for select to authenticated
  using (
    visibility = 'public'
    or (select has_right(auth.uid(), id, null, 'enter'))
  );
create policy "world creation follows the node policy"
  on worlds for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select can_create_world(auth.uid()))
  );
create policy "world stewards may update their world"
  on worlds for update to authenticated
  using ((select has_right(auth.uid(), id, null, 'steward')))
  with check ((select has_right(auth.uid(), id, null, 'steward')));

-- objects (spec section 8, point 2): Enter to read; Shape on the parent scope to
-- insert; Shape on the object itself to update or remove.
create policy "objects are readable with enter"
  on objects for select to authenticated
  using ((select has_right(auth.uid(), world_id, null, 'enter')));
create policy "objects are created with shape on the parent scope"
  on objects for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select has_right(auth.uid(), world_id, parent_id, 'shape'))
  );
create policy "objects are updated with shape on the object"
  on objects for update to authenticated
  using ((select has_right(auth.uid(), world_id, id, 'shape')))
  with check ((select has_right(auth.uid(), world_id, id, 'shape')));
create policy "objects are removed with shape on the object"
  on objects for delete to authenticated
  using ((select has_right(auth.uid(), world_id, id, 'shape')));

-- souls follow their object: Enter on the world to read, Shape on the object to change.
create policy "souls are readable with enter"
  on souls for select to authenticated
  using ((select has_right(
    auth.uid(),
    (select o.world_id from objects o where o.id = object_id),
    null, 'enter'
  )));
create policy "souls are given with shape on the object"
  on souls for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select has_right(
      auth.uid(),
      (select o.world_id from objects o where o.id = object_id),
      object_id, 'shape'
    ))
  );
create policy "souls are updated with shape on the object"
  on souls for update to authenticated
  using ((select has_right(
    auth.uid(),
    (select o.world_id from objects o where o.id = object_id),
    object_id, 'shape'
  )))
  with check ((select has_right(
    auth.uid(),
    (select o.world_id from objects o where o.id = object_id),
    object_id, 'shape'
  )));
create policy "souls are removed with shape on the object"
  on souls for delete to authenticated
  using ((select has_right(
    auth.uid(),
    (select o.world_id from objects o where o.id = object_id),
    object_id, 'shape'
  )));

-- rights (spec section 8, point 3): governance is transparent by default;
-- granting and revoking require Steward on the granted scope, so no one can
-- grant wider than a scope they steward.
create policy "rights are readable with enter on their scope"
  on rights for select to authenticated
  using (
    world_id is null
    or (select has_right(auth.uid(), world_id, null, 'enter'))
  );
create policy "rights are granted by stewards of the scope"
  on rights for insert to authenticated
  with check (
    granted_by = (select auth.uid())
    and (select has_right(auth.uid(), world_id, object_id, 'steward'))
  );
create policy "rights are revoked by stewards of the scope"
  on rights for delete to authenticated
  using ((select has_right(auth.uid(), world_id, object_id, 'steward')));

-- world_events (spec section 8, point 5): readable with Enter; inserts happen only
-- through triggers and server routes. Append-only: no update or delete policies exist.
create policy "events are readable with enter"
  on world_events for select to authenticated
  using ((select has_right(auth.uid(), world_id, null, 'enter')));

-- rules: readable with Enter; defined and changed by world stewards.
create policy "rules are readable with enter"
  on rules for select to authenticated
  using ((select has_right(auth.uid(), world_id, null, 'enter')));
create policy "rules are defined by world stewards"
  on rules for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (select has_right(auth.uid(), world_id, null, 'steward'))
  );
create policy "rules are updated by world stewards"
  on rules for update to authenticated
  using ((select has_right(auth.uid(), world_id, null, 'steward')))
  with check ((select has_right(auth.uid(), world_id, null, 'steward')));
create policy "rules are removed by world stewards"
  on rules for delete to authenticated
  using ((select has_right(auth.uid(), world_id, null, 'steward')));

-- conversations and messages: private to their participant.
create policy "conversations belong to their participant"
  on conversations for select to authenticated
  using (user_id = (select auth.uid()));
create policy "conversations start with enter"
  on conversations for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select has_right(auth.uid(), world_id, null, 'enter'))
  );
create policy "messages follow their conversation"
  on messages for select to authenticated
  using (exists (
    select 1 from conversations c
    where c.id = conversation_id and c.user_id = (select auth.uid())
  ));
create policy "messages are written in own conversations"
  on messages for insert to authenticated
  with check (exists (
    select 1 from conversations c
    where c.id = conversation_id and c.user_id = (select auth.uid())
  ));
