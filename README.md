# Momentum

Conversations with Claude become interconnected multiplayer 3D worlds. The AI
WordPress of interconnected 3D worlds: this repository plus a Supabase project,
a Vercel deploy, and an Anthropic key is a complete node anyone can run.

The single source of truth is [momentum-spec.md](./momentum-spec.md). Working
agreements for building live in [CLAUDE.md](./CLAUDE.md).

## Status

Phase 1 (The walking skeleton): everything from Phase 0, plus the world page —
a React Three Fiber scene with ground plane and gradient skyboxes, avatars via
Realtime presence with interpolated movement broadcast, and a chat panel wired
to the creator agent (tools 1–6: query_world, create_object, create_objects,
update_object, remove_object, set_skybox). Claude's mutations broadcast live
to every visitor through `realtime.broadcast_changes`, and the narration feed
renders `world_events` as they happen.

Set `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL_BUILDER` in the environment to
give the node its creator agent; without them the world is walkable but the
chat panel reports the missing configuration.

## Stack

Next.js (App Router, TypeScript) on Vercel. Supabase: Postgres with `pgvector`
and `ltree`, Auth (Google), Realtime, Storage. React Three Fiber arrives in
Phase 1. Anthropic API for the creator agent and souls, model IDs from env only.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and fill in the Supabase URL and anon
   key (Project Settings, API in the Supabase dashboard). The service role key
   is needed only for the seed script and later server routes.

3. Apply migrations to the hosted project:

   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push
   ```

4. In the Supabase dashboard, enable the Google provider (Authentication,
   Sign In / Up) and add the deployed URL plus `http://localhost:3000` to the
   redirect allowlist (Authentication, URL Configuration).

5. Plant the node:

   ```bash
   node --env-file=.env.local scripts/seed.mjs --name "Your node name"
   ```

6. Run locally:

   ```bash
   npm run dev
   ```

7. After your first Google sign-in, appoint yourself node steward:

   ```bash
   node --env-file=.env.local scripts/seed.mjs --name "Your node name" --steward you@example.com
   ```

## Deploy

`vercel` for a preview deploy, `vercel --prod` for production. Set the
environment variables from `.env.local` in the Vercel project first.

## Governance in one breath

Four rights, nested by implication: Steward implies Shape implies Voice implies
Enter. Grants attach to the node, a world, or a subtree, and cascade downward.
One SQL function, `has_right`, is the single source of truth; every RLS policy
calls it, so the database enforces for Claude exactly what it enforces for you.
