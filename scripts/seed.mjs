#!/usr/bin/env node
// Momentum Phase 0 seed.
//
// Creates (or renames) the single node row with creation_policy 'invited', and
// optionally grants node Steward to a signed-in user. Run it twice: once to
// plant the node, and once more after the first Google sign-in to appoint the
// first steward.
//
// Usage:
//   node --env-file=.env.local scripts/seed.mjs --name "Node name"
//   node --env-file=.env.local scripts/seed.mjs --name "Node name" --steward person@example.com
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the env.
// The service role is used only here, at the operator's own keyboard: RLS has
// no policy that could bootstrap the very first steward.

import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const { values } = parseArgs({
  options: {
    name: { type: "string" },
    steward: { type: "string" },
  },
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceRoleKey) {
  console.error(
    "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. " +
      "Run with: node --env-file=.env.local scripts/seed.mjs"
  );
  process.exit(1);
}

const supabase = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function ensureNode(name) {
  const { data: existing, error: readError } = await supabase
    .from("node")
    .select("id, name, creation_policy")
    .limit(1);
  if (readError) throw new Error(`Reading node failed: ${readError.message}`);

  if (existing && existing.length > 0) {
    const node = existing[0];
    if (name && name !== node.name) {
      const { error } = await supabase
        .from("node")
        .update({ name })
        .eq("id", node.id);
      if (error) throw new Error(`Renaming node failed: ${error.message}`);
      console.log(`Node renamed: "${node.name}" is now "${name}".`);
    } else {
      console.log(
        `Node "${node.name}" already exists (creation_policy: ${node.creation_policy}).`
      );
    }
    return node.id;
  }

  if (!name) {
    console.error("No node exists yet. Provide one with --name.");
    process.exit(1);
  }

  const { data, error } = await supabase
    .from("node")
    .insert({ name, creation_policy: "invited" })
    .select("id")
    .single();
  if (error) throw new Error(`Creating node failed: ${error.message}`);
  console.log(`Node "${name}" planted, creation_policy 'invited'.`);
  return data.id;
}

async function grantNodeSteward(email) {
  const { data: userList, error: listError } =
    await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listError) throw new Error(`Listing users failed: ${listError.message}`);

  const user = userList.users.find(
    (u) => u.email?.toLowerCase() === email.toLowerCase()
  );
  if (!user) {
    console.error(
      `No user with email ${email} has signed in yet. ` +
        "Sign in with Google on the deployed app first, then rerun."
    );
    process.exit(1);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, handle, display_name")
    .eq("id", user.id)
    .single();
  if (profileError || !profile) {
    throw new Error(
      "The user exists but has no profile row; the handle_new_user trigger " +
        "should have created one on first sign-in."
    );
  }

  const { data: existingGrant, error: grantReadError } = await supabase
    .from("rights")
    .select("id")
    .is("world_id", null)
    .is("object_id", null)
    .eq("subject_user", user.id)
    .eq("granted", "steward")
    .limit(1);
  if (grantReadError) {
    throw new Error(`Reading rights failed: ${grantReadError.message}`);
  }
  if (existingGrant && existingGrant.length > 0) {
    console.log(`${profile.display_name} already stewards this node.`);
    return;
  }

  const { error } = await supabase.from("rights").insert({
    world_id: null,
    object_id: null,
    subject_user: user.id,
    granted: "steward",
    granted_by: user.id,
  });
  if (error) throw new Error(`Granting steward failed: ${error.message}`);
  console.log(
    `${profile.display_name} (@${profile.handle}) now stewards this node.`
  );
}

await ensureNode(values.name?.trim());
if (values.steward) {
  await grantNodeSteward(values.steward.trim());
}
