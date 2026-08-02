import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Appearance,
  Geometry,
  MutationResult,
  ObjectKind,
  Skybox,
  Transform,
  WorldEvent,
  WorldFull,
  WorldObject,
} from "./types";

// All world mutations live here and run on the caller's own Supabase client,
// so row level security enforces delegated authority. Nothing in this module
// ever escalates or retries with elevated credentials.

export type {
  Appearance,
  Geometry,
  MutationResult,
  Transform,
  WorldEvent,
  WorldFull,
  WorldObject,
} from "./types";

export type World = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  visibility: "public" | "unlisted" | "private";
  created_by: string;
  created_at: string;
};

export type CreateWorldInput = {
  name: string;
  description?: string;
};

export type CreateWorldResult =
  | { world: World; refusal?: undefined; error?: undefined }
  | { world?: undefined; refusal: string; error?: undefined }
  | { world?: undefined; refusal?: undefined; error: string };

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

const REFUSAL_INVITED =
  "This node is invite only: beginning a world needs a node grant. " +
  "Ask a node steward to grant you access, then try again.";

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
    // 42501: row level security refused the insert. The database said no,
    // and the answer travels to chat as a plain sentence, not a stack trace.
    if (error.code === "42501") {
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

const WORLD_COLUMNS =
  "id, slug, name, description, parent_world_id, is_scenario, scenario_note, " +
  "skybox, settings, visibility, entry_policy, fork_policy, soul_autonomy, " +
  "created_by, created_at";

const OBJECT_COLUMNS =
  "id, world_id, parent_id, kind, name, transform, geometry, appearance, " +
  "content, attributes, created_by, updated_at";

// RLS on update and delete filters rows rather than raising, so an empty
// result is the database's way of saying no. One sentence covers it.
const REFUSAL_NO_SHAPE =
  "Nothing changed: the object does not exist here, or you lack Shape on it.";

export async function getWorldBySlug(
  supabase: SupabaseClient,
  slug: string
): Promise<WorldFull | null> {
  const { data } = await supabase
    .from("worlds")
    .select(WORLD_COLUMNS)
    .eq("slug", slug)
    .maybeSingle();
  return (data as unknown as WorldFull) ?? null;
}

// Self-service entry: grants Enter when the world's entry policy is open.
// Returns false when the world is invited/request-only (or does not exist).
export async function enterWorld(
  supabase: SupabaseClient,
  worldId: string
): Promise<boolean> {
  const { data, error } = await supabase.rpc("enter_world", {
    p_world: worldId,
  });
  return !error && data === true;
}

export async function listObjects(
  supabase: SupabaseClient,
  worldId: string
): Promise<WorldObject[]> {
  const { data } = await supabase
    .from("objects")
    .select(OBJECT_COLUMNS)
    .eq("world_id", worldId)
    .order("updated_at", { ascending: true });
  return (data as unknown as WorldObject[]) ?? [];
}

export async function listRecentEvents(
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

export type CreateObjectInput = {
  parent_id?: string | null;
  kind?: ObjectKind;
  name: string;
  transform?: Partial<Transform>;
  geometry?: Geometry;
  appearance?: Appearance;
  content?: Record<string, unknown>;
  attributes?: Record<string, unknown>;
};

function fullTransform(t?: Partial<Transform>): Transform {
  return {
    p: t?.p ?? [0, 0, 0],
    r: t?.r ?? [0, 0, 0],
    s: t?.s ?? [1, 1, 1],
  };
}

function objectRow(worldId: string, createdBy: string, input: CreateObjectInput) {
  return {
    world_id: worldId,
    parent_id: input.parent_id ?? null,
    kind: input.kind ?? "object",
    name: input.name,
    transform: fullTransform(input.transform),
    geometry: input.geometry ?? { type: "box" },
    appearance: input.appearance ?? {},
    content: input.content ?? {},
    attributes: input.attributes ?? {},
    created_by: createdBy,
  };
}

const REFUSAL_NO_SHAPE_CREATE =
  "The database refused: creating here needs Shape on the parent scope.";

export async function createObject(
  supabase: SupabaseClient,
  worldId: string,
  createdBy: string,
  input: CreateObjectInput
): Promise<MutationResult<WorldObject>> {
  const { data, error } = await supabase
    .from("objects")
    .insert(objectRow(worldId, createdBy, input))
    .select(OBJECT_COLUMNS)
    .single();
  if (error) {
    if (error.code === "42501") return { refusal: REFUSAL_NO_SHAPE_CREATE };
    return { error: error.message };
  }
  return { data: data as unknown as WorldObject };
}

// Batch creation: one insert statement, one realtime burst. Items may parent
// onto existing objects only; nest by creating zones first, contents after.
export async function createObjects(
  supabase: SupabaseClient,
  worldId: string,
  createdBy: string,
  inputs: CreateObjectInput[]
): Promise<MutationResult<WorldObject[]>> {
  const { data, error } = await supabase
    .from("objects")
    .insert(inputs.map((input) => objectRow(worldId, createdBy, input)))
    .select(OBJECT_COLUMNS);
  if (error) {
    if (error.code === "42501") return { refusal: REFUSAL_NO_SHAPE_CREATE };
    return { error: error.message };
  }
  return { data: data as unknown as WorldObject[] };
}

export type ObjectPatch = {
  name?: string;
  transform?: Partial<Transform>;
  geometry?: Geometry;
  appearance?: Appearance;
  content?: Record<string, unknown>;
  attributes?: Record<string, unknown>;
};

export async function updateObject(
  supabase: SupabaseClient,
  worldId: string,
  id: string,
  patch: ObjectPatch
): Promise<MutationResult<WorldObject>> {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.transform !== undefined) {
    // Partial transforms merge against the current row so the agent can nudge
    // a position without restating scale and rotation.
    const { data: current } = await supabase
      .from("objects")
      .select("transform")
      .eq("id", id)
      .maybeSingle();
    const base = (current?.transform as Transform) ?? undefined;
    row.transform = {
      p: patch.transform.p ?? base?.p ?? [0, 0, 0],
      r: patch.transform.r ?? base?.r ?? [0, 0, 0],
      s: patch.transform.s ?? base?.s ?? [1, 1, 1],
    };
  }
  if (patch.geometry !== undefined) row.geometry = patch.geometry;
  if (patch.appearance !== undefined) row.appearance = patch.appearance;
  if (patch.content !== undefined) row.content = patch.content;
  if (patch.attributes !== undefined) row.attributes = patch.attributes;

  const { data, error } = await supabase
    .from("objects")
    .update(row)
    .eq("id", id)
    .eq("world_id", worldId)
    .select(OBJECT_COLUMNS);
  if (error) return { error: error.message };
  const rows = data as unknown as WorldObject[];
  if (!rows || rows.length === 0) return { refusal: REFUSAL_NO_SHAPE };
  return { data: rows[0] };
}

export async function removeObject(
  supabase: SupabaseClient,
  worldId: string,
  id: string
): Promise<MutationResult<{ id: string; name: string }>> {
  const { data, error } = await supabase
    .from("objects")
    .delete()
    .eq("id", id)
    .eq("world_id", worldId)
    .select("id, name");
  if (error) return { error: error.message };
  const rows = data as { id: string; name: string }[];
  if (!rows || rows.length === 0) return { refusal: REFUSAL_NO_SHAPE };
  return { data: rows[0] };
}

export async function setSkybox(
  supabase: SupabaseClient,
  worldId: string,
  skybox: Skybox
): Promise<MutationResult<Skybox>> {
  const { data, error } = await supabase
    .from("worlds")
    .update({ skybox })
    .eq("id", worldId)
    .select("skybox");
  if (error) return { error: error.message };
  const rows = data as { skybox: Skybox }[];
  if (!rows || rows.length === 0) {
    return {
      refusal: "Nothing changed: setting the skybox needs Steward on the world.",
    };
  }
  return { data: rows[0].skybox };
}

// The single write path into world_events (see the Phase 1 migration):
// actor_user is pinned server-side to the caller, actor_agent names who acted
// on their behalf.
export async function logEvent(
  supabase: SupabaseClient,
  worldId: string,
  type: string,
  payload: Record<string, unknown> = {},
  agent: string | null = null
): Promise<void> {
  await supabase.rpc("log_world_event", {
    p_world: worldId,
    p_type: type,
    p_payload: payload,
    p_agent: agent,
  });
}
