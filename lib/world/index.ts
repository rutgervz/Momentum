import type { SupabaseClient } from "@supabase/supabase-js";

// All world mutations live here and run on the caller's own Supabase client,
// so row level security enforces delegated authority. Nothing in this module
// ever escalates or retries with elevated credentials. Claude uses these same
// functions through the agent executor — there is no separate AI path.

export type World = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  visibility: "public" | "unlisted" | "private";
  created_by: string;
  created_at: string;
};

export type WorldDetail = World & {
  skybox: { kind?: string; preset?: string; url?: string; prompt?: string };
  settings: { spawn?: { p?: [number, number, number]; ry?: number } };
  soul_autonomy: string;
  entry_policy: string;
  fork_policy: string;
};

export type Transform = {
  p: [number, number, number];
  r: [number, number, number];
  s: [number, number, number];
};

export type WorldObject = {
  id: string;
  world_id: string;
  parent_id: string | null;
  path: string;
  kind: "zone" | "object" | "portal" | "marker";
  name: string;
  transform: Transform;
  geometry: { type: string; text?: string; asset_url?: string };
  appearance: {
    color?: string;
    emissive?: string;
    opacity?: number;
    label?: string;
    glow?: boolean;
  };
  content: Record<string, unknown>;
  attributes: Record<string, unknown>;
  created_by: string;
  updated_at: string;
};

export type WorldEvent = {
  id: number;
  world_id: string;
  actor_user: string | null;
  actor_agent: string | null;
  type: string;
  payload: Record<string, unknown>;
  created_at: string;
};

export type Refusable<T> =
  | { ok: T; refusal?: undefined; error?: undefined }
  | { ok?: undefined; refusal: string; error?: undefined }
  | { ok?: undefined; refusal?: undefined; error: string };

export const OBJECT_COLUMNS =
  "id, world_id, parent_id, path, kind, name, transform, geometry, appearance, content, attributes, created_by, updated_at";

const DEFAULT_TRANSFORM: Transform = { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] };

const REFUSAL_INVITED =
  "This node is invite only: beginning a world needs a node grant. " +
  "Ask a node steward to grant you access, then try again.";

const REFUSAL_SHAPE =
  "The database refused this: it needs the Shape right on this part of the world. " +
  "A steward can grant it.";

function isRlsDenial(error: { code?: string } | null): boolean {
  return error?.code === "42501";
}

function slugify(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const suffix = Math.random().toString(36).slice(2, 6);
  return base ? `${base}-${suffix}` : `world-${suffix}`;
}

function pathLabel(id: string): string {
  return id.replace(/-/g, "");
}

// ---------------------------------------------------------------------------
// Worlds

export type CreateWorldInput = { name: string; description?: string };
export type CreateWorldResult =
  | { world: World; refusal?: undefined; error?: undefined }
  | { world?: undefined; refusal: string; error?: undefined }
  | { world?: undefined; refusal?: undefined; error: string };

export async function createWorld(
  supabase: SupabaseClient,
  input: CreateWorldInput
): Promise<CreateWorldResult> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { refusal: "Sign in before beginning a world." };
  }

  const name = input.name.trim();
  if (!name) {
    return { refusal: "A world needs a name." };
  }

  const { data, error } = await supabase
    .from("worlds")
    .insert({
      slug: slugify(name),
      name,
      description: input.description?.trim() || null,
      created_by: user.id,
    })
    .select("id, slug, name, description, visibility, created_by, created_at")
    .single();

  if (error) {
    if (isRlsDenial(error)) {
      return { refusal: REFUSAL_INVITED };
    }
    return { error: error.message };
  }

  return { world: data as World };
}

export async function listVisibleWorlds(
  supabase: SupabaseClient
): Promise<World[]> {
  const { data } = await supabase
    .from("worlds")
    .select("id, slug, name, description, visibility, created_by, created_at")
    .order("created_at", { ascending: false });
  return (data as World[]) ?? [];
}

export async function getWorldBySlug(
  supabase: SupabaseClient,
  slug: string
): Promise<WorldDetail | null> {
  const { data } = await supabase
    .from("worlds")
    .select(
      "id, slug, name, description, visibility, created_by, created_at, skybox, settings, soul_autonomy, entry_policy, fork_policy"
    )
    .eq("slug", slug)
    .maybeSingle();
  return (data as WorldDetail) ?? null;
}

export async function setWorldSkybox(
  supabase: SupabaseClient,
  worldId: string,
  skybox: { kind: string; preset?: string }
): Promise<Refusable<true>> {
  const { data, error } = await supabase
    .from("worlds")
    .update({ skybox })
    .eq("id", worldId)
    .select("id");
  if (error) {
    return isRlsDenial(error) ? { refusal: REFUSAL_SHAPE } : { error: error.message };
  }
  if (!data || data.length === 0) {
    return {
      refusal:
        "Changing the sky needs the Steward right on this world; the database refused the update.",
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Objects

export async function getWorldObjects(
  supabase: SupabaseClient,
  worldId: string
): Promise<WorldObject[]> {
  const { data } = await supabase
    .from("objects")
    .select(OBJECT_COLUMNS)
    .eq("world_id", worldId)
    .order("path", { ascending: true });
  return (data as WorldObject[]) ?? [];
}

export type CreateObjectInput = {
  parent_id?: string | null;
  kind?: WorldObject["kind"];
  name: string;
  transform?: Partial<Transform>;
  geometry?: WorldObject["geometry"];
  appearance?: WorldObject["appearance"];
  content?: Record<string, unknown>;
  attributes?: Record<string, unknown>;
};

function completeTransform(t?: Partial<Transform>): Transform {
  return {
    p: t?.p ?? DEFAULT_TRANSFORM.p,
    r: t?.r ?? DEFAULT_TRANSFORM.r,
    s: t?.s ?? DEFAULT_TRANSFORM.s,
  };
}

// Batch creation: ids and ltree paths are assigned here, parents may be other
// entries in the same batch (referenced by index via parent_ref), and the whole
// set goes to Postgres as one insert — one statement, one realtime burst.
export type BatchObjectInput = CreateObjectInput & { parent_ref?: number };

export async function createObjects(
  supabase: SupabaseClient,
  worldId: string,
  inputs: BatchObjectInput[]
): Promise<Refusable<WorldObject[]>> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { refusal: "Sign in first." };
  if (inputs.length === 0) return { ok: [] };

  const externalParents = [
    ...new Set(
      inputs
        .map((i) => i.parent_id)
        .filter((p): p is string => typeof p === "string")
    ),
  ];
  const parentPaths = new Map<string, string>();
  if (externalParents.length > 0) {
    // The world filter matters: a parent from another world must not lend its
    // path prefix (and with it, subtree-right cascades) to objects here.
    const { data: parents, error } = await supabase
      .from("objects")
      .select("id, path")
      .eq("world_id", worldId)
      .in("id", externalParents);
    if (error) return { error: error.message };
    for (const p of parents ?? []) parentPaths.set(p.id, p.path);
    const missing = externalParents.filter((id) => !parentPaths.has(id));
    if (missing.length > 0) {
      return { error: `Unknown parent object(s): ${missing.join(", ")}` };
    }
  }

  const rows = [] as Array<Record<string, unknown>>;
  const assigned: Array<{ id: string; path: string }> = [];
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    const id = crypto.randomUUID();
    let parentId: string | null = null;
    let parentPath: string | null = null;
    if (input.parent_ref !== undefined && input.parent_ref !== null) {
      if (
        !Number.isInteger(input.parent_ref) ||
        input.parent_ref < 0 ||
        input.parent_ref >= i
      ) {
        return {
          error: `parent_ref ${input.parent_ref} must be the index of an earlier entry in this batch`,
        };
      }
      parentId = assigned[input.parent_ref].id;
      parentPath = assigned[input.parent_ref].path;
    } else if (input.parent_id) {
      parentId = input.parent_id;
      parentPath = parentPaths.get(input.parent_id) ?? null;
    }
    const path = parentPath ? `${parentPath}.${pathLabel(id)}` : pathLabel(id);
    assigned.push({ id, path });
    rows.push({
      id,
      world_id: worldId,
      parent_id: parentId,
      path,
      kind: input.kind ?? "object",
      name: input.name,
      transform: completeTransform(input.transform),
      geometry: input.geometry ?? { type: "box" },
      appearance: input.appearance ?? {},
      content: input.content ?? {},
      attributes: input.attributes ?? {},
      created_by: user.id,
    });
  }

  const { data, error } = await supabase
    .from("objects")
    .insert(rows)
    .select(OBJECT_COLUMNS);

  if (error) {
    return isRlsDenial(error) ? { refusal: REFUSAL_SHAPE } : { error: error.message };
  }
  return { ok: (data as WorldObject[]) ?? [] };
}

export async function createObject(
  supabase: SupabaseClient,
  worldId: string,
  input: CreateObjectInput
): Promise<Refusable<WorldObject>> {
  const result = await createObjects(supabase, worldId, [input]);
  if (result.ok) return { ok: result.ok[0] };
  return result as Refusable<WorldObject>;
}

export type ObjectPatch = {
  name?: string;
  transform?: Partial<Transform>;
  geometry?: WorldObject["geometry"];
  appearance?: WorldObject["appearance"];
  content?: Record<string, unknown>;
  attributes?: Record<string, unknown>;
};

// Partial update: jsonb fields are shallow-merged over the current row, which
// the caller must be able to read (Enter) and update (Shape on the object).
export async function updateObject(
  supabase: SupabaseClient,
  objectId: string,
  patch: ObjectPatch
): Promise<Refusable<WorldObject>> {
  const { data: current, error: readError } = await supabase
    .from("objects")
    .select(OBJECT_COLUMNS)
    .eq("id", objectId)
    .maybeSingle();
  if (readError) return { error: readError.message };
  if (!current) return { refusal: "That object does not exist here, or Enter is missing." };

  const row = current as WorldObject;
  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.transform) update.transform = { ...row.transform, ...patch.transform };
  if (patch.geometry) update.geometry = { ...row.geometry, ...patch.geometry };
  if (patch.appearance) update.appearance = { ...row.appearance, ...patch.appearance };
  if (patch.content) update.content = { ...row.content, ...patch.content };
  if (patch.attributes) update.attributes = { ...row.attributes, ...patch.attributes };
  if (Object.keys(update).length === 0) return { ok: row };

  const { data, error } = await supabase
    .from("objects")
    .update(update)
    .eq("id", objectId)
    .select(OBJECT_COLUMNS);

  if (error) {
    return isRlsDenial(error) ? { refusal: REFUSAL_SHAPE } : { error: error.message };
  }
  if (!data || data.length === 0) {
    // RLS filtered the update to zero rows: readable, but not shapeable.
    return { refusal: REFUSAL_SHAPE };
  }
  return { ok: data[0] as WorldObject };
}

export async function removeObject(
  supabase: SupabaseClient,
  objectId: string
): Promise<Refusable<{ id: string; name: string }>> {
  const { data, error } = await supabase
    .from("objects")
    .delete()
    .eq("id", objectId)
    .select("id, name");
  if (error) {
    return isRlsDenial(error) ? { refusal: REFUSAL_SHAPE } : { error: error.message };
  }
  if (!data || data.length === 0) {
    return { refusal: REFUSAL_SHAPE };
  }
  return { ok: data[0] as { id: string; name: string } };
}

// ---------------------------------------------------------------------------
// Events and governance

export async function getRecentEvents(
  supabase: SupabaseClient,
  worldId: string,
  limit = 50
): Promise<WorldEvent[]> {
  const { data } = await supabase
    .from("world_events")
    .select("id, world_id, actor_user, actor_agent, type, payload, created_at")
    .eq("world_id", worldId)
    .order("id", { ascending: false })
    .limit(limit);
  return ((data as WorldEvent[]) ?? []).reverse();
}

export async function logWorldEvent(
  supabase: SupabaseClient,
  worldId: string,
  type: string,
  payload: Record<string, unknown> = {},
  agent: string | null = null
): Promise<void> {
  // Best effort: a failed narration line must never fail the mutation it follows.
  await supabase.rpc("log_world_event", {
    p_world: worldId,
    p_type: type,
    p_payload: payload,
    p_agent: agent,
  });
}

export type Governance = {
  enter: boolean;
  voice: boolean;
  shape: boolean;
  steward: boolean;
};

export async function getGovernance(
  supabase: SupabaseClient,
  worldId: string,
  userId: string
): Promise<Governance> {
  const check = async (right: string) => {
    const { data } = await supabase.rpc("has_right", {
      p_user: userId,
      p_world: worldId,
      p_object: null,
      p_right: right,
    });
    return data === true;
  };
  const [enter, voice, shape, steward] = await Promise.all([
    check("enter"),
    check("voice"),
    check("shape"),
    check("steward"),
  ]);
  return { enter, voice, shape, steward };
}

export async function grantRightByHandle(
  supabase: SupabaseClient,
  worldId: string,
  handle: string,
  right: "enter" | "voice" | "shape" | "steward"
): Promise<Refusable<{ handle: string; right: string }>> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { refusal: "Sign in first." };

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, handle")
    .eq("handle", handle.trim().replace(/^@/, ""))
    .maybeSingle();
  if (!profile) {
    return { refusal: `No one with the handle @${handle} has signed in on this node yet.` };
  }

  const { error } = await supabase.from("rights").insert({
    world_id: worldId,
    object_id: null,
    subject_user: profile.id,
    granted: right,
    granted_by: user.id,
  });
  if (error) {
    if (isRlsDenial(error)) {
      return { refusal: "Granting rights here needs the Steward right on this world." };
    }
    return { error: error.message };
  }
  return { ok: { handle: profile.handle, right } };
}
