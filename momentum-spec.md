# Momentum — Build Specification v0.2

The name is decided: Momentum, carrying its own history into a new body.

Prepared for implementation with Claude Code. This document is self-contained: schema, governance, realtime design, agent tools, payments, capacity tiers, phases, and acceptance criteria. Heritage references to the original Momentum codebase are in the appendix and are inspiration, not dependencies.

## 1. Vision

A conversation with Claude becomes a place. The chat interface is the only creation surface: you describe, Claude builds, and the 3D world renders live for everyone standing in it. A vision paper or policy paper can be poured in and comes out as a navigable multiplayer world where the elements of the text are alive — you walk up to the farmer, the peat soil, the deadline, and they answer from their position in the system. Worlds can be forked into scenarios, so groups can ask "what if" and walk through the answer together. Game dynamics can be layered on in plain language. The platform is small, honest, and built on one primitive.

The positioning: Momentum is the AI WordPress of interconnected 3D worlds. That sentence carries four architectural commitments. First, a node is an installation: this repository plus a Supabase project, a Vercel deploy, and an Anthropic key is a complete node anyone can run — Phase 0 is deliberately the "one afternoon install." Second, Claude replaces the entire theme, page-builder, and plugin economy: where WordPress grew a marketplace of human-made extensions, Momentum's worlds, templates, rules, and connectors are things Claude builds in conversation. Third, worlds interconnect the way the web always has: portals are hyperlinks, and a portal may lead to a world on this node or on any other node on the internet, with no shared infrastructure required. Fourth, deep federation (portable identity across nodes) and a hosted multi-tenant offering are later chapters that this design must never make impossible, only never rush.

## 2. The one primitive

A world is a tree of objects with attributes. That is the entire ontology.

1. A zone is an object with children.
2. A soul is an object with a persona attached.
3. A document fragment is content carried by an object.
4. A scenario is a fork of the tree.
5. A rule is data attached to the tree, interpreted by a tiny engine.
6. Governance is rows that reference subtrees.

Humans and Claude share one mutation API. There is no separate "AI path" — Claude acts through the same authenticated, permission-checked operations a human editor would use.

## 3. Principles

1. Chat is the creation surface. Forms and inspectors are secondary conveniences, never the primary path.
2. Every mutation is attributed twice: the human principal and the acting agent. Claude never exceeds the rights of the person it builds for. This is enforced by the database, not by convention: the agent loop calls Supabase with the caller's own JWT, so row level security applies to Claude exactly as it applies to the person.
3. Governance is data. Four rights, one tree, cascade downward. Anyone can ask in chat who may do what, and the answer comes from the same table the database enforces.
4. Provenance is permanent. Every world knows the document it grew from and the world it forked from. Forks copy the snapshot, not the rights. Lineage is visible in both directions and is never editable.
5. Autonomy is generous in branches, conservative in the trunk. Souls hold Voice by default; Shape only within their own subtree when stewards allow it; wider autonomy only inside scenario forks.
6. Ship walkable slices. Every phase ends with something a group of real people can stand inside.

## 4. Goals

1. From "new world" in chat to a shared walkable space in under one minute.
2. From uploading a paper to a navigable world with living souls in under ten minutes.
3. Two or more people see each other and see Claude's mutations appear live, with no manual refresh, at any point after Phase 1.
4. Google sign-in as the only ceremony. No wallets, no seed phrases, no separate accounts.
5. The platform is extensible by Claude itself: Claude Code can add capabilities using only this spec and the repository.

## 5. Non-goals for v1

1. Custom text-to-3D mesh generation. Worlds are built from primitives, a curated glTF library, and generated or preset skyboxes. Mesh generation APIs can slot into `geometry` later without schema changes.
2. Physics authority. Ground plane plus simple collision capsule only. No server-side physics.
3. Big-room scale during Phases 0 through 5. Everyday worlds are tuned for up to roughly 50 concurrent visitors on Supabase Realtime alone. The 2000-concurrent node is a designed-for capability, specified in section 9.2, and gets built when a sponsored event demands it — funded infrastructure, not speculative infrastructure.
4. Voice chat, VR, and native apps.
5. Deep federation: shared or portable identity across nodes comes later. Navigation-level interconnection (portals to worlds on other nodes) is in scope from the moment portals exist.
6. Crypto and anything on-chain. Payments themselves are in scope on bank rails (section 15); crypto rails may return only after bank rails have proven the pattern.

## 6. Stack

1. Next.js (App Router, TypeScript) on Vercel. One repository, one deployable.
2. Supabase: Postgres with `pgvector` and `ltree`, Auth (Google provider), Realtime (presence, broadcast, postgres_changes), Storage (documents, assets, skyboxes).
3. React Three Fiber + drei for the world viewer. No Babylon dependency.
4. Anthropic API for the creator agent, soul conversations, and the scenario runner. Model IDs are configuration, never hardcoded: `ANTHROPIC_MODEL_BUILDER` for the creator loop, `ANTHROPIC_MODEL_SOULS` for soul chats (may be a faster model).
5. Embeddings via Voyage AI (`voyage-3`, 1024 dimensions) to match the existing Wubbo pattern. Provider is isolated behind one module so it can be swapped.
6. Skybox generation via Blockade Labs API, environment-gated. Without a key, worlds use a set of bundled preset skyboxes and gradient environments. This must degrade gracefully.

### 6.1 Environment

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=        # server only; used for ingest and system tasks, never for agent mutations
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL_BUILDER=
ANTHROPIC_MODEL_SOULS=
VOYAGE_API_KEY=
BLOCKADE_LABS_API_KEY=            # optional
MOLLIE_API_KEY=                   # Phase 6
STRIPE_SECRET_KEY=                # Phase 6
STRIPE_WEBHOOK_SECRET=            # Phase 6
NEXT_PUBLIC_APP_URL=
```

### 6.2 Repository layout

```
app/
  (commons)/page.tsx          # constellation landing
  w/[slug]/page.tsx           # world view: 3D canvas + chat panel
  api/agent/route.ts          # creator agent loop (streaming)
  api/soul/route.ts           # soul conversations (streaming)
  api/ingest/route.ts         # document upload + embed
  api/rules-tick/route.ts     # rules engine webhook target
lib/
  supabase/                   # clients (browser, server, service)
  world/                      # tree queries, mutations, snapshots
  agent/                      # tool definitions + executor
  souls/
  rules/
  embeddings/
components/
  world/                      # R3F scene, objects, avatars, skybox
  chat/
  commons/
supabase/
  migrations/
```

## 7. Data model

Postgres, via Supabase migrations. Extensions: `pgcrypto`, `vector`, `ltree`.

```sql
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
```

### 7.1 Portals and interconnection

A portal is an object of kind `portal` whose `content.target` is either `{ "world_slug": "..." }` for a world on this node or `{ "url": "https://..." }` for a world on any other Momentum node. Walking through a same-node portal is a soft transition (leave channel, join channel, fade); a cross-node portal is honest navigation, exactly like following a hyperlink between two WordPress sites — the person arrives as themselves on the other node under that node's policies, signing in there if its policies require it. This is the whole of interconnection v1, and it is enough: the web grew on links long before it had shared identity. Portals always render their destination name and node, so nobody steps through a door without knowing where it leads.

## 8. Governance: four rights, one function

Rights are nested by implication: Steward implies Shape implies Voice implies Enter. A grant attaches to a scope: the node (world_id null), a whole world (object_id null), or a subtree (object_id set, resolved through `objects.path`). Expired grants are ignored.

One SQL function is the single source of truth, used by every RLS policy and exposed read-only in the UI so governance is explainable:

```sql
create or replace function has_right(
  p_user uuid, p_world uuid, p_object uuid, p_right right_t
) returns boolean
language sql stable security definer as $$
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
```

Baseline policies, expressed as behavior (implement as RLS on each table):

1. Worlds: readable when `visibility = 'public'` or the user has Enter. A world's creator receives a Steward grant on creation, written in the same transaction.
2. Objects and souls: readable with Enter on the world; insert, update, delete require Shape on the parent scope (for inserts) or on the object itself (for updates and removals).
3. Rights: readable with Enter (governance is transparent by default); insert and delete require Steward on the granted scope. No one can grant a right wider than a scope they steward.
4. World creation: allowed when node `creation_policy` is `open`; when `invited`, requires a node-scope Enter-or-higher grant; `approved` additionally requires a node steward to flip a request flag. Keep this check in one place, a `can_create_world(p_user)` function.
5. `world_events`: insert via triggers and server routes only; readable with Enter. Events are append-only; no update or delete policies exist at all.
6. Souls' mutations run through the server soul route, which enforces `capabilities.shape_subtree` and, for scenario autonomy, `worlds.is_scenario`. The database still applies RLS underneath using the invoking user's JWT.

Dual attribution is structural: `world_events.actor_user` carries the human principal, `actor_agent` carries `claude` or `soul:<id>`. Direct manual edits leave `actor_agent` null.

Performance note for every RLS policy: call the function through a scalar subselect, as in `using ( (select has_right(auth.uid(), world_id, null, 'enter')) )`, so Postgres evaluates it once per statement as an initplan instead of once per row. Reading a two-thousand-object world must cost one rights check, not two thousand.

## 9. Realtime design

One Supabase Realtime channel per world: `world:{world_id}`.

1. Presence: each connected client tracks `{ user_id, display_name, avatar, transform }`. Presence state renders the avatar list and name labels.
2. Broadcast, event `transform`: avatar movement at most 12 messages per second per client, with client-side interpolation (lerp position, slerp rotation) so movement stays smooth at low rates. Ephemeral; never written to the database.
3. Broadcast from database for world mutations: triggers on `objects` (insert, update, delete) call `realtime.broadcast_changes` into the world's private channel, authorized through RLS on `realtime.messages`. Every client applies changes directly to the scene graph. Do not use `postgres_changes` for this: broadcast is the mode Supabase's own benchmarks recommend for scale, and its typical latency is under 50ms where WAL-based `postgres_changes` sits around 50 to 200ms. This is what makes Claude's building visible to everyone within a blink of each tool call.
4. The same trigger pattern on `world_events` (insert) drives the narration feed ("Claude placed seven standing stones", "the River speaks"), soul speech bubbles, and rule effects.

Movement hygiene is mandatory, not optional: clients send transforms only while actually moving (idle avatars are silent), at most 10 per second, quantized to two decimals, in one flat payload. Fan-out is quadratic — delivered messages per second are roughly rate × movers × (others present) — so hygiene is what keeps a ten-person session around a few hundred messages per second and a twenty-five-person workshop in the low thousands, both comfortably inside configurable project limits.

Ordering and recovery: the scene is state-based, so a client that reconnects simply refetches the world snapshot (one query on `objects` by `world_id`) and resubscribes. `world_events.id` provides a strictly increasing sequence if replay is ever needed.

### 9.1 The exit ramp

All movement and presence traffic in the client goes through one small `SyncTransport` interface (`join`, `leave`, `sendTransform`, `onTransform`, `onPresence`). The default implementation is the Supabase channel described above. When a world sustains roughly twenty-five or more simultaneous movers, or session message economics start to matter, the hot path moves to a dedicated stateful worker (Cloudflare Durable Objects or PartyKit, or a small Fly.io service — the spiritual heir of posbus) behind the same interface. Postgres remains the source of truth for world state either way; authoritative mutations keep flowing exactly as in section 9. No schema change, no client rewrite, one adapter swap.

### 9.2 Capacity tiers and the 2000 mark

The original Momentum carried thousands of concurrent participants at Odyssey events. One node of the new Momentum must be able to do the same, when someone chooses to bear the costs. Three tiers, each an operational step rather than a rewrite:

Tier 1, everyday: Supabase Realtime as specified above. Comfortable to roughly 200 concurrent on the node (free plan) or 500 (Pro), with everyday worlds holding up to about 50 people each.

Tier 2, gathering: the same architecture with raised Supabase limits (connection and message limits are configurable per project on paid plans) and the event sharded across worlds — the pattern Odyssey actually ran: a central hub plus many team worlds, so no single broadcast domain carries the whole crowd.

Tier 3, the big room: a dedicated sync worker takes over presence and movement behind the `SyncTransport` interface from 9.1. The worker is stateful (Cloudflare Durable Objects, PartyKit, or a small Elixir or Go service — posbus's spiritual heir), and does two things Supabase channels cannot: spatial interest management (the world divided into cells; each client receives only nearby cells) and batched ticks (aggregated snapshots at 10 per second instead of per-client fan-out). That turns quadratic fan-out into linear delivery: 2000 connections receiving compact nearby-cell snapshots is on the order of hundreds of megabits, which one well-sized server or a set of Durable Objects carries without drama. Supabase remains untouched as auth, truth, storage, and mutation stream; the worker holds only ephemeral positions.

Costs stay transparent and borne, not hidden: an event at Tier 3 runs on capacity paid for through a sponsorship (section 15), visible in the world it carries. Nobody subsidizes anybody invisibly, including us.

## 10. The creator agent

Route: `POST /api/agent` (streaming). Input: `conversation_id`, user message. The route authenticates the caller, builds context, and runs a tool-use loop against the Anthropic API until the model stops calling tools. Text deltas stream to the chat panel. Every tool execution goes through `lib/world` mutations using the caller's Supabase JWT, so RLS enforces delegated authority, and writes a `world_events` row with dual attribution.

Context assembly per call:

1. System prompt: the creator persona, the world's governance summary (what this user may do), the compact world snapshot, the available geometry types and glTF asset catalog, and placement conventions (ground plane at y 0, meters, spawn faces negative z).
2. The compact snapshot format: a nested outline of objects with id, kind, name, rounded transform, geometry type, one-line content hint. Cap at roughly 4000 tokens; beyond that, summarize zone by zone and let the model call `query_world` for detail.

Tools (names and essential parameters; full JSON Schemas live in `lib/agent/tools.ts`):

1. `query_world(scope_object_id?, detail?)` — returns the snapshot for a subtree at higher detail.
2. `create_object(parent_id?, kind, name, transform, geometry, appearance?, content?)`.
3. `create_objects(objects: [...])` — batch creation, used heavily by document-to-world; server assigns ids and paths, one insert statement, one realtime burst.
4. `update_object(id, patch)` — partial update of transform, appearance, content, name, attributes.
5. `remove_object(id)`.
6. `set_skybox(prompt?, preset?)` — with a Blockade Labs key and a prompt, generate and store to Storage; otherwise select from presets. Always writes `worlds.skybox`.
7. `give_soul(object_id, name, persona, stance, knowledge, capabilities?)`.
8. `search_document(document_id, query, k?)` — pgvector similarity over chunks; returns chunk ids and content for grounding and for `content.source_chunk_ids`.
9. `fork_world(name, scenario_note)` — permitted per `fork_policy`; see section 12.
10. `define_rule(name, definition)` — validates against the rule schema in section 13.
11. `grant_right(subject, scope, right, expires_at?)` — thin wrapper over an insert into `rights`; RLS makes this Steward-only, the tool just surfaces clean errors.
12. `emit_event(type, payload)` — narrative beats, scenario ticks, game signals.

Failure behavior: tool errors (including RLS denials) return to the model as tool results, and the model explains plainly in chat what it could not do and why. No silent retries with elevated credentials, ever.

## 11. Souls

Route: `POST /api/soul` (streaming). Input: `conversation_id` (with `object_id` set). Clicking any object with a soul opens a conversation panel titled with the soul's name.

System prompt assembly: persona, stance, knowledge, the object's own subtree snapshot, the world's recent `world_events` (last 50), and the top document chunks retrieved for the current user message. The soul speaks in first person, from its position in the system, and may disagree with other souls.

Capabilities: with `voice` only, the soul has no tools. With `shape_subtree` true and world policy `shape_in_subtree` or better, the soul receives `update_object`, `create_object`, and `emit_event` variants hard-scoped to its own subtree; the server validates scope before executing and the acting JWT remains the conversing user's. Under `open_in_forks`, scenario forks widen the scope to the whole world while the trunk keeps the narrow rule.

Every soul utterance that matters (a stated reaction during a scenario, a change it makes) is written as a `world_events` row with `actor_agent = 'soul:<object_id>'`, so speech bubbles and the narration feed come from the same stream as everything else.

## 12. Documents to worlds, and forking

Ingest: `POST /api/ingest` accepts a PDF or text upload, stores the file, extracts text, chunks at roughly 800 tokens with overlap, embeds via Voyage, writes `documents` and `document_chunks`. This route uses the service role for the write but records `created_by` as the caller.

Generation flow, run inside the ordinary creator chat: the user attaches or references an ingested document and asks for a world. The agent first produces a world plan in structured form (zones with themes, objects with the fragment each carries, souls with persona and stance, a skybox prompt, portals between zones), presents it in chat for a quick human yes, then executes with `create_objects` batches, `give_soul` calls, and `set_skybox`. `worlds.source_document_id` records provenance. Target: under ten minutes from upload to walkable.

Forking: `fork_world` creates a new world row with `parent_world_id` set, copies the full object subtree (id-remapped, paths rebuilt), copies souls, and grants the forker Steward on the fork. Rights do not copy. The trunk is never touched. Lineage is rendered in the commons and on the world's info panel, both upstream and downstream, and cannot be edited or hidden.

Scenario runs: in a fork, the user injects an event in chat ("drought, summer 2027, extraction doubled"). The scenario runner, a mode of the creator agent, writes the event, then gives each relevant soul a bounded reaction turn (round-robin, at most two rounds per injected event): each soul states its response and, within its autonomy, changes the world. Changes arrive live through the normal channels. The run ends with a short synthesis in chat. Comparing a fork with its trunk side by side is a later addition and must not block this phase.

## 13. Rules and game dynamics

Rules are data written by Claude through `define_rule`:

```json
{
  "trigger":   { "event_type": "object.entered", "filter": { "object_id": "..." } },
  "condition": { ">=": [ { "count_events": { "type": "insight.collected", "by": "same_user" } }, 3 ] },
  "effect":    [ { "update_object": { "id": "...", "patch": { "attributes": { "game": { "locked": false } } } } },
                 { "emit_event": { "type": "portal.unlocked" } } ]
}
```

The interpreter is deliberately tiny: a JSON-logic subset (comparisons, and, or, count of matching events, attribute reads) and two effect kinds (mutations, emit). It runs in `POST /api/rules-tick`, invoked by a Supabase database webhook on `world_events` inserts, evaluates enabled rules for that world, executes effects with the service role but writes `actor_agent = 'rule:<rule_id>'` and `actor_user` as the triggering user. Client-side triggers that only the client can see (proximity, object clicked, object entered) are emitted by the client as events first, so the engine has one input stream. If the interpreter cannot express a wanted dynamic, extend the subset; do not embed a scripting language.

## 14. The commons

The landing page is the constellation: every `public` world drawn as a node on a 2D canvas, scenario forks clustered around their trunks with visible lineage edges, presence counts per world (from Realtime), search over names and descriptions, and a "begin a world" action gated by the node's creation policy. Stewards of the node can feature worlds. Keep it beautiful and calm; this page is the first thing everyone sees. A 3D constellation with slowly counter-rotating rings, in homage to the Momentum universe view, is a welcome later flourish and explicitly not part of any early phase.

## 15. Payments on bank rails

Money enters Momentum through ordinary bank rails first: Mollie (bringing iDEAL and the Dutch and European reality) and Stripe (bringing global cards and wallets), both behind one `PaymentProvider` interface in `lib/payments/`. Crypto rails are explicitly deferred until the bank-rail pattern has proven itself.

The elegant part is what a payment does: it grants rights. A ticket, a pass, a membership, a certificate — all of them resolve to a row in `rights` with an appropriate scope and expiry, written by the payment webhook in the buyer's name. Payments and governance are one system, not two.

Three purposes, in order of importance:

1. Capacity sponsorship: a person or organization bears the costs of a node, a world, or an event (including a Tier 3 big room). Sponsorships are public by default and visible in the world they carry.
2. Access: paid entry to a world or event. The product defines which right is granted (usually Enter or Voice), for how long, and at what price.
3. Membership and certificates: recurring or long-lived grants, the bank-rail form of the certificate idea — a certificate that gives a vote begins as a certificate that gives a right.

Schema additions:

```sql
create table products (
  id uuid primary key default gen_random_uuid(),
  world_id uuid references worlds(id) on delete cascade,   -- null = node-level product
  name text not null,
  kind text not null,                     -- 'sponsorship' | 'access' | 'membership'
  grants right_t,                         -- null for pure sponsorship
  grant_object_id uuid references objects(id),
  duration interval,                      -- null = permanent
  price_cents int not null,
  currency text not null default 'EUR',
  active boolean not null default true,
  created_by uuid not null references profiles(id)
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  user_id uuid not null references profiles(id),
  provider text not null,                 -- 'mollie' | 'stripe'
  provider_ref text not null,
  amount_cents int not null,
  currency text not null,
  status text not null,                   -- 'pending' | 'paid' | 'failed' | 'refunded'
  public boolean not null default true,   -- sponsorships show themselves
  created_at timestamptz not null default now()
);
```

Routes: `POST /api/payments/checkout` creates the provider session; `POST /api/payments/webhook` verifies provider signatures, marks the payment, and writes the granted `rights` row (and its removal on refund) in one transaction. Products are created by stewards of their scope, in chat like everything else ("make a €10 day pass for this world that grants Voice").

## 16. Phases and acceptance

Each phase ends walkable. Do not begin a phase before the previous one's acceptance passes on the production URL.

### Phase 0 — Foundation (target: one afternoon)

Repository scaffold, Supabase project, migrations from section 7, RLS policies from section 8, Google sign-in via Supabase Auth, first deploy on Vercel, seed script creating the node row and granting the first user node Steward.

Acceptance:
1. Given a fresh browser, when a person visits the production URL and signs in with Google, then a profile row exists and the commons renders (empty is fine).
2. Given the node policy is `invited`, when a signed-in user without a node grant tries to create a world, then the action is refused with a clear message, and succeeds after a node steward grants them access.

### Phase 1 — The walking skeleton (target: one focused weekend)

World creation, the world page with R3F scene (ground, preset skybox, spawn point), avatars via presence, movement broadcast with interpolation, the chat panel wired to the creator agent with tools 1 through 6, live `postgres_changes` application, the narration feed.

Acceptance, the Annelie test:
1. Given two browsers with two Google accounts in the same world, when user A asks Claude in chat for "a ring of seven standing stones with a fire in the middle", then within seconds both browsers show the stones and the fire, without refresh.
2. Given the same session, when either user walks, then the other sees smooth movement and a name label.
3. Given user B holds Enter but not Shape, when user B asks Claude to remove a stone, then the refusal is explained in chat and nothing changes; the event log shows only A's creation events with `actor_agent = 'claude'`.
4. Given a reconnect (laptop lid closed and reopened), when the client resubscribes, then the world state is complete and consistent.

### Phase 2 — Documents and souls

Ingest route, `search_document`, `give_soul`, the soul conversation panel, the plan-then-build document flow, `set_skybox` with generation when a key is present.

Acceptance:
1. Given the pilot paper is uploaded, when the user asks for a world from it, then Claude presents a plan (zones, objects, souls, skybox), and after a yes builds a world with at least three zones and five souls in under ten minutes total.
2. Given the built world, when a visitor clicks the farmer and asks a question the paper addresses, then the soul answers in character, grounded in its fragment, and the answer's chunk references exist in `document_chunks`.
3. Given a soul with `voice` only, when a user asks it to change the world, then it declines in character and no mutation occurs.

### Phase 3 — Scenarios and forking

`fork_world`, the scenario runner with bounded soul rounds, lineage on the commons and world panels.

Acceptance:
1. Given a trunk world, when a user with fork rights forks "drought, summer 2027", then the fork is a complete copy, the forker is its Steward, and the trunk's `world_events` show no new mutations.
2. Given the fork, when the drought event is injected, then at least three souls respond visibly (speech in the feed, changes where autonomy allows) and a synthesis appears in chat.
3. Given the commons, when it renders, then the fork appears connected to its trunk by a lineage edge.

### Phase 4 — Game dynamics

Rules table, interpreter, `define_rule`, client-emitted proximity and interaction events, a minimal HUD for scores and goals from `attributes.game`.

Acceptance:
1. Given a world, when the steward says in chat "when someone has collected three insights, the portal to the second zone opens", then Claude writes the rule, and a user who collects three insight objects sees the portal unlock, live, for everyone.
2. Given a disabled rule, when its trigger fires, then nothing happens.

### Phase 5 — Connectors and plugin surfaces

MCP connectors configured on the creator agent (Miro, Canva, Google Docs to start), plus an `embed` geometry type rendering an iframe surface on an in-world panel object, with per-world allowlisted origins.

Acceptance:
1. Given a connected Miro account, when the user asks Claude to bring a named board into the strategy zone, then a panel object appears showing the live board.
2. Given a Google Doc the user can access, when they ask for it as a readable tablet in-world, then the panel renders its content.
3. Given an origin not on the world's allowlist, when an embed is attempted, then it is refused with a clear message.

### Phase 6 — Payments on bank rails

The `PaymentProvider` interface with Mollie and Stripe implementations, products, checkout, webhook, rights granting, public sponsorship display.

Acceptance:
1. Given a steward has created a day-pass product in chat, when a visitor pays via iDEAL through Mollie, then a Voice grant with the correct expiry exists within seconds of the webhook, and the visitor can speak to souls without any manual step.
2. Given a refund is issued at the provider, when the webhook arrives, then the granted right is removed and the payment shows `refunded`.
3. Given a sponsorship purchase, when it completes, then the sponsor appears on the world's info panel, and can opt out of visibility at purchase time.

### Phase 7 — The big room

Built when a sponsored event demands it, funded by that event. The Tier 3 sync worker behind `SyncTransport`, spatial interest management, batched ticks, the hub-and-shard event pattern, and a load test proving 2000 simulated concurrent participants on one node.

Acceptance:
1. Given the load test, when 2000 simulated clients join the hub-and-shard layout, then p95 movement latency stays under 150ms and Supabase mutation flow is unaffected.
2. Given the everyday tiers, when no event is running, then the worker is dormant or absent and everyday worlds run purely on Tier 1 with no behavioral difference.

## 17. Success signals

1. Upload to walkable world in under ten minutes, measured on the pilot paper.
2. A first real group session with five or more simultaneous people in one world, held on the production URL.
3. Someone forks and runs a scenario without being prompted to.
4. Claude Code implements a Phase 5 connector using only this spec and the repository, without human-written glue.
5. Someone outside our circle installs their own node from the repository and links a portal to one of our worlds.
6. A sponsored event carries 2000 concurrent people on one node — Momentum at Odyssey scale, on bank rails.

## 18. Open decisions

1. The pilot document. Default proposal: the Dutch water crisis analysis, whose actors (farmers, drinking water companies, peat, the KRW deadline) make ideal souls. Thriving Grounds or a Re-Creation piece would work as well and pull the atmosphere softer.
2. Which payment provider goes live first. Mollie brings iDEAL and fits the first audience; Stripe brings global reach. The adapter makes the order a scheduling choice, not an architectural one.
3. Skybox generation key from day one, or presets first. Presets are fully sufficient for Phases 0 through 2.
4. Domain and node name.
5. When a hosted multi-tenant offering (the wordpress.com to this wordpress.org) becomes worth opening. A strategic question, not a v1 question.

## Appendix — Momentum heritage

The platform inherits ideas, not code, from github.com/momentum-xyz. What was mined and where it landed:

1. The generic object tree with attributes (`ubercontroller/universe`, the `object` and `attribute` tables) became sections 2 and 7.
2. The admin cascade (`CheckIsIndirectAdmin`) became the four-rights model with subtree cascade in section 8.
3. The hosting allow list became the node `creation_policy`.
4. The posbus message vocabulary (user transforms, object add and remove, attribute change, teleport, fly-to) served as the requirements checklist for section 9; Supabase Realtime replaces the custom binary protocol at this scale.
5. The 2023 `plugin_creator_openai` action grammar (spawn, transform, recolor, rename, remove) matured into the tool set of section 10.
6. The universe view with counter-rotating rings (`UniverseBuilderHelper`) inspires the commons in section 14, including the detail that people and worlds share one constellation.
7. Blockade Labs skybox generation (`api_skybox.go`) returns as `set_skybox`.

The Go and Babylon codebases remain where they are, honored and retired.
