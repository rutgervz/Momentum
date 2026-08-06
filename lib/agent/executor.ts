import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createObjects,
  getWorldObjects,
  logWorldEvent,
  removeObject,
  setWorldSkybox,
  updateObject,
  type BatchObjectInput,
  type ObjectPatch,
  type WorldObject,
} from "@/lib/world";
import { SKYBOX_PRESETS } from "./tools";

// Tool execution for the creator agent. Every mutation goes through lib/world
// on the caller's own Supabase client, so RLS enforces delegated authority.
// Tool errors — including RLS denials — return to the model as tool results,
// and the model explains plainly in chat what it could not do and why.
// No silent retries with elevated credentials, ever (spec section 10).

export type ToolOutcome = {
  result: string;
  isError: boolean;
  mutated: boolean;
};

const ACTOR = "claude";

function outlineObject(o: WorldObject): Record<string, unknown> {
  return {
    id: o.id,
    parent_id: o.parent_id,
    kind: o.kind,
    name: o.name,
    transform: o.transform,
    geometry: o.geometry,
    appearance: o.appearance,
  };
}

export async function executeAgentTool(
  supabase: SupabaseClient,
  worldId: string,
  toolName: string,
  input: Record<string, unknown>
): Promise<ToolOutcome> {
  switch (toolName) {
    case "query_world": {
      const objects = await getWorldObjects(supabase, worldId);
      const scope = input.scope_object_id as string | undefined;
      let visible = objects;
      if (scope) {
        const root = objects.find((o) => o.id === scope);
        visible = root
          ? objects.filter((o) => o.path.startsWith(root.path))
          : [];
      }
      return {
        result: JSON.stringify({ count: visible.length, objects: visible.map(outlineObject) }),
        isError: false,
        mutated: false,
      };
    }

    case "create_object":
    case "create_objects": {
      const inputs: BatchObjectInput[] =
        toolName === "create_object"
          ? [input as unknown as BatchObjectInput]
          : ((input.objects as BatchObjectInput[]) ?? []);
      if (inputs.length === 0) {
        return { result: "No objects given.", isError: true, mutated: false };
      }
      const result = await createObjects(supabase, worldId, inputs);
      if (!result.ok) {
        return {
          result: result.refusal ?? result.error ?? "That did not work.",
          isError: true,
          mutated: false,
        };
      }
      const created = result.ok;
      for (const obj of created) {
        await logWorldEvent(
          supabase,
          worldId,
          "object.created",
          { object_id: obj.id, name: obj.name, kind: obj.kind },
          ACTOR
        );
      }
      return {
        result: JSON.stringify({
          created: created.map((o) => ({ id: o.id, name: o.name, path: o.path })),
        }),
        isError: false,
        mutated: true,
      };
    }

    case "update_object": {
      const result = await updateObject(
        supabase,
        input.id as string,
        (input.patch ?? {}) as ObjectPatch
      );
      if (!result.ok) {
        return {
          result: result.refusal ?? result.error ?? "That did not work.",
          isError: true,
          mutated: false,
        };
      }
      await logWorldEvent(
        supabase,
        worldId,
        "object.updated",
        { object_id: result.ok.id, name: result.ok.name },
        ACTOR
      );
      return {
        result: JSON.stringify({ updated: outlineObject(result.ok) }),
        isError: false,
        mutated: true,
      };
    }

    case "remove_object": {
      const result = await removeObject(supabase, input.id as string);
      if (!result.ok) {
        return {
          result: result.refusal ?? result.error ?? "That did not work.",
          isError: true,
          mutated: false,
        };
      }
      await logWorldEvent(
        supabase,
        worldId,
        "object.removed",
        { object_id: result.ok.id, name: result.ok.name },
        ACTOR
      );
      return {
        result: JSON.stringify({ removed: result.ok }),
        isError: false,
        mutated: true,
      };
    }

    case "set_skybox": {
      const preset = input.preset as string;
      if (!SKYBOX_PRESETS.includes(preset as (typeof SKYBOX_PRESETS)[number])) {
        return { result: `Unknown preset: ${preset}`, isError: true, mutated: false };
      }
      const result = await setWorldSkybox(supabase, worldId, {
        kind: "preset",
        preset,
      });
      if (!result.ok) {
        return {
          result: result.refusal ?? result.error ?? "That did not work.",
          isError: true,
          mutated: false,
        };
      }
      await logWorldEvent(supabase, worldId, "world.skybox_set", { preset }, ACTOR);
      return { result: JSON.stringify({ skybox: preset }), isError: false, mutated: true };
    }

    default:
      return { result: `Unknown tool: ${toolName}`, isError: true, mutated: false };
  }
}
