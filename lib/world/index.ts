import type { SupabaseClient } from "@supabase/supabase-js";

// All world mutations live here and run on the caller's own Supabase client,
// so row level security enforces delegated authority. Nothing in this module
// ever escalates or retries with elevated credentials.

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
