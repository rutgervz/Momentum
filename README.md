# Momentum

Conversations with Claude become interconnected multiplayer 3D worlds. The AI
WordPress of interconnected 3D worlds: this repository plus a Supabase project,
a Vercel deploy, and an Anthropic key is a complete node anyone can run.

The single source of truth is [momentum-spec.md](./momentum-spec.md). Working
agreements for building live in [CLAUDE.md](./CLAUDE.md).

## Status

Phase 1 (the walking skeleton): the world page with the React Three Fiber
scene, presence avatars, movement over SyncTransport, the creator agent (tools
1 through 6) with streaming chat, and the live narration feed — on top of the
Phase 0 foundation (scaffold, migrations, Google sign-in, commons, seed).
governance, realtime broadcast), Google sign-in via Supabase Auth, the commons
page, and the node seed script.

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
