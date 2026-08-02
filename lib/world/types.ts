// The one primitive: a world is a tree of objects with attributes.
// These types mirror the schema in supabase/migrations and are shared by the
// server routes, the agent executor, and the 3D client.

export type Vec3 = [number, number, number];

export type Transform = {
  p: Vec3; // position, meters, ground plane at y 0
  r: Vec3; // rotation, radians
  s: Vec3; // scale
};

export type GeometryType =
  | "box"
  | "sphere"
  | "cylinder"
  | "cone"
  | "torus"
  | "plane"
  | "text"
  | "gltf";

export type Geometry = {
  type: GeometryType;
  text?: string; // for type 'text'
  asset_url?: string; // for type 'gltf'
};

export type Appearance = {
  color?: string;
  emissive?: string;
  opacity?: number;
  label?: string;
  glow?: boolean;
};

export type ObjectKind = "zone" | "object" | "portal" | "marker";

export type WorldObject = {
  id: string;
  world_id: string;
  parent_id: string | null;
  kind: ObjectKind;
  name: string;
  transform: Transform;
  geometry: Geometry;
  appearance: Appearance;
  content: Record<string, unknown>;
  attributes: Record<string, unknown>;
  created_by: string;
  updated_at: string;
};

export type Skybox =
  | { kind?: undefined } // empty jsonb default: fall back to the default preset
  | { kind: "preset"; name: string }
  | { kind: "gradient"; top: string; horizon: string; bottom: string }
  | { kind: "generated"; url: string; prompt?: string };

export type WorldFull = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  parent_world_id: string | null;
  is_scenario: boolean;
  scenario_note: string | null;
  skybox: Skybox;
  settings: { spawn?: { p: Vec3; r: Vec3 } } & Record<string, unknown>;
  visibility: "public" | "unlisted" | "private";
  entry_policy: "open" | "invited" | "request";
  fork_policy: "stewards" | "shapers" | "anyone_with_enter" | "closed";
  soul_autonomy: "voice_only" | "shape_in_subtree" | "open_in_forks";
  created_by: string;
  created_at: string;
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

// Mutations resolve to exactly one of these three. A refusal is the database
// saying no (RLS); it travels to chat as a plain sentence.
export type MutationResult<T> =
  | { data: T; refusal?: undefined; error?: undefined }
  | { data?: undefined; refusal: string; error?: undefined }
  | { data?: undefined; refusal?: undefined; error: string };
