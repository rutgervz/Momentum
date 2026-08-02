import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createObject,
  createObjects,
  listObjects,
  logEvent,
  removeObject,
  setSkybox,
  updateObject,
  type CreateObjectInput,
  type ObjectPatch,
} from "@/lib/world";
import { buildSnapshot } from "@/lib/world/snapshot";
import type { Skybox, WorldObject } from "@/lib/world/types";

// Executes one tool call for the creator agent. The Supabase client carries
// the conversing person's JWT, so RLS applies to Claude exactly as it applies
// to them; refusals return to the model as tool errors to be explained in
// chat, never retried with elevated credentials.

export type ToolContext = {
  supabase: SupabaseClient;
  worldId: string;
  userId: string;
};

export type ToolOutcome = {
  result: string;
  isError: boolean;
  // A short human line for the client's activity indicator.
  activity: string;
};

const ACTOR = "claude";

function ok(activity: string, result: unknown): ToolOutcome {
  return {
    result: typeof result === "string" ? result : JSON.stringify(result),
    isError: false,
    activity,
  };
}

function no(activity: string, message: string): ToolOutcome {
  return { result: message, isError: true, activity };
}

function summarize(objects: WorldObject[]) {
  return objects.map((o) => ({ id: o.id, kind: o.kind, name: o.name }));
}

export async function executeCreatorTool(
  ctx: ToolContext,
  name: string,
  input: Record<string, unknown>
): Promise<ToolOutcome> {
  const { supabase, worldId, userId } = ctx;

  switch (name) {
    case "query_world": {
      const objects = await listObjects(supabase, worldId);
      const scope = input.scope_object_id as string | undefined;
      return ok(
        "surveying the world",
        buildSnapshot(objects, scope ? { rootId: scope } : {})
      );
    }

    case "create_object": {
      const res = await createObject(
        supabase,
        worldId,
        userId,
        input as CreateObjectInput
      );
      if (res.refusal !== undefined) return no("a creation was refused", res.refusal);
      if (res.error !== undefined) return no("a creation failed", res.error);
      await logEvent(
        supabase,
        worldId,
        "object.created",
        { count: 1, objects: summarize([res.data]) },
        ACTOR
      );
      return ok(`shaping ${res.data.name}`, { created: summarize([res.data]) });
    }

    case "create_objects": {
      const inputs = (input.objects ?? []) as CreateObjectInput[];
      const res = await createObjects(supabase, worldId, userId, inputs);
      if (res.refusal !== undefined) return no("a creation was refused", res.refusal);
      if (res.error !== undefined) return no("a creation failed", res.error);
      await logEvent(
        supabase,
        worldId,
        "object.created",
        { count: res.data.length, objects: summarize(res.data) },
        ACTOR
      );
      return ok(`shaping ${res.data.length} objects`, {
        created: summarize(res.data),
      });
    }

    case "update_object": {
      const res = await updateObject(
        supabase,
        worldId,
        input.id as string,
        (input.patch ?? {}) as ObjectPatch
      );
      if (res.refusal !== undefined) return no("a change was refused", res.refusal);
      if (res.error !== undefined) return no("a change failed", res.error);
      await logEvent(
        supabase,
        worldId,
        "object.updated",
        { id: res.data.id, name: res.data.name },
        ACTOR
      );
      return ok(`reshaping ${res.data.name}`, { updated: summarize([res.data]) });
    }

    case "remove_object": {
      const res = await removeObject(supabase, worldId, input.id as string);
      if (res.refusal !== undefined) return no("a removal was refused", res.refusal);
      if (res.error !== undefined) return no("a removal failed", res.error);
      await logEvent(
        supabase,
        worldId,
        "object.removed",
        { id: res.data.id, name: res.data.name },
        ACTOR
      );
      return ok(`removing ${res.data.name}`, { removed: res.data });
    }

    case "set_skybox": {
      const skybox: Skybox = input.gradient
        ? { kind: "gradient", ...(input.gradient as Record<string, string>) as {
            top: string; horizon: string; bottom: string;
          } }
        : { kind: "preset", name: (input.preset as string) ?? "dusk" };
      const res = await setSkybox(supabase, worldId, skybox);
      if (res.refusal !== undefined) return no("the sky was refused", res.refusal);
      if (res.error !== undefined) return no("the sky change failed", res.error);
      await logEvent(supabase, worldId, "world.skybox", { skybox }, ACTOR);
      return ok("repainting the sky", { skybox: res.data });
    }

    default:
      return no("an unknown tool", `Unknown tool: ${name}`);
  }
}
