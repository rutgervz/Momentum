-- Momentum Phase 0, migration 1: extensions, enums, tables (spec section 7).
set search_path = public, extensions;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema extensions;
create extension if not exists ltree with schema extensions;

create type visibility_t as enum ('public', 'unlisted', 'private');
create type entry_policy_t as enum ('open', 'invited', 'request');
create type fork_policy_t as enum ('stewards', 'shapers', 'anyone_with_enter', 'closed');
create type soul_autonomy_t as enum ('voice_only', 'shape_in_subtree', 'open_in_forks');
create type right_t as enum ('enter', 'voice', 'shape', 'steward');
create type creation_policy_t as enum ('open', 'invited', 'approved');
create type object_kind_t as enum ('zone', 'object', 'portal', 'marker');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  handle text unique not null,
  display_name text not null,
  avatar jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table node (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  creation_policy creation_policy_t not null default 'invited',
  settings jsonb not null default '{}'::jsonb
);
-- exactly one row in v1

create table groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references profiles(id)
);

create table group_members (
  group_id uuid references groups(id) on delete cascade,
  user_id uuid references profiles(id) on delete cascade,
  added_by uuid references profiles(id),
  primary key (group_id, user_id)
);

create table documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  storage_path text not null,
  mime text not null,
  extracted_text text,
  created_by uuid not null references profiles(id),
  created_at timestamptz not null default now()
);

create table document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(id) on delete cascade,
  chunk_index int not null,
  content text not null,
  embedding vector(1024)
);
create index on document_chunks using ivfflat (embedding vector_cosine_ops);

create table worlds (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  description text,
  parent_world_id uuid references worlds(id),
  is_scenario boolean not null default false,
  scenario_note text,
  source_document_id uuid references documents(id),
  skybox jsonb not null default '{}'::jsonb,       -- { kind: 'preset'|'generated'|'gradient', url?, prompt? }
  settings jsonb not null default '{}'::jsonb,      -- { spawn: {p,r}, ambience, ... }
  visibility visibility_t not null default 'unlisted',
  entry_policy entry_policy_t not null default 'open',
  fork_policy fork_policy_t not null default 'shapers',
  soul_autonomy soul_autonomy_t not null default 'voice_only',
  created_by uuid not null references profiles(id),
  created_at timestamptz not null default now()
);

create table objects (
  id uuid primary key default gen_random_uuid(),
  world_id uuid not null references worlds(id) on delete cascade,
  parent_id uuid references objects(id) on delete cascade,
  path ltree not null,                              -- materialized path of object ids (dot separated, hyphenless uuids)
  kind object_kind_t not null default 'object',
  name text not null,
  transform jsonb not null default '{"p":[0,0,0],"r":[0,0,0],"s":[1,1,1]}'::jsonb,
  geometry jsonb not null default '{"type":"box"}'::jsonb,  -- type: box|sphere|cylinder|cone|torus|plane|text|gltf ; asset_url for gltf
  appearance jsonb not null default '{}'::jsonb,    -- { color, emissive, opacity, label, glow }
  content jsonb not null default '{}'::jsonb,       -- { fragment, source_chunk_ids[], links[] }
  attributes jsonb not null default '{}'::jsonb,    -- namespaced free-form, e.g. { "game": {...}, "miro": {...} }
  created_by uuid not null references profiles(id),
  updated_at timestamptz not null default now()
);
create index on objects using gist (path);
create index on objects (world_id);

create table souls (
  object_id uuid primary key references objects(id) on delete cascade,
  name text not null,
  persona text not null,                            -- system prompt core: who am I, how do I speak
  stance text,                                      -- my position and interests in this system
  knowledge text,                                   -- grounding text (usually the carried fragment, expanded)
  capabilities jsonb not null default '{"voice": true, "shape_subtree": false}'::jsonb,
  memory jsonb not null default '{}'::jsonb,        -- rolling summary of notable interactions
  created_by uuid not null references profiles(id)
);

create table rights (
  id uuid primary key default gen_random_uuid(),
  world_id uuid references worlds(id) on delete cascade,  -- null = node scope
  object_id uuid references objects(id) on delete cascade, -- null = whole world (or whole node)
  subject_user uuid references profiles(id) on delete cascade,
  subject_group uuid references groups(id) on delete cascade,
  granted right_t not null,
  granted_by uuid not null references profiles(id),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check (num_nonnulls(subject_user, subject_group) = 1)
);
create index on rights (world_id, granted);
create index on rights (subject_user);
create index on rights (subject_group);

create table world_events (
  id bigint generated always as identity primary key,
  world_id uuid not null references worlds(id) on delete cascade,
  actor_user uuid references profiles(id),          -- the human principal (null only for system)
  actor_agent text,                                 -- null = direct human action; 'claude' = builder; 'soul:<object_id>' = a soul
  type text not null,                               -- object.created, object.updated, object.removed, soul.spoke, scenario.event, rule.fired, ...
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on world_events (world_id, id);

create table rules (
  id uuid primary key default gen_random_uuid(),
  world_id uuid not null references worlds(id) on delete cascade,
  name text not null,
  definition jsonb not null,                        -- { trigger: {type, filter}, condition: <json-logic subset>, effect: [<mutations|emit>] }
  enabled boolean not null default true,
  created_by uuid not null references profiles(id)
);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  world_id uuid not null references worlds(id) on delete cascade,
  object_id uuid references objects(id) on delete cascade,  -- null = creation chat; set = soul chat
  user_id uuid not null references profiles(id),
  created_at timestamptz not null default now()
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  role text not null,                               -- 'user' | 'assistant'
  content jsonb not null,
  created_at timestamptz not null default now()
);
