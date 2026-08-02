import type Anthropic from "@anthropic-ai/sdk";
import { SKYBOX_PRESETS } from "@/lib/world/skybox";

// The creator agent's tools, numbers 1 through 6 of spec section 10. Every
// execution goes through lib/world on the caller's own JWT; these schemas are
// the whole surface Claude sees.

const TRANSFORM_SCHEMA = {
  type: "object" as const,
  description:
    "Position p [x,y,z] in meters (ground at y 0), rotation r [x,y,z] in radians, scale s [x,y,z]. Omitted parts default to p [0,0,0], r [0,0,0], s [1,1,1].",
  properties: {
    p: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
    r: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
    s: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
  },
};

const GEOMETRY_SCHEMA = {
  type: "object" as const,
  description:
    "Shape of the object. Primitives are unit sized before scaling: box 1m cube, sphere radius 0.5, cylinder/cone radius 0.5 height 1, torus radius 0.5, plane 1x1 (lies flat), text renders the 'text' field, gltf loads 'asset_url'.",
  properties: {
    type: {
      type: "string",
      enum: ["box", "sphere", "cylinder", "cone", "torus", "plane", "text", "gltf"],
    },
    text: { type: "string", description: "The string to render for type 'text'." },
    asset_url: { type: "string", description: "URL of a .glb/.gltf for type 'gltf'." },
  },
  required: ["type"],
};

const APPEARANCE_SCHEMA = {
  type: "object" as const,
  description: "Visual dressing. Colors are CSS hex strings.",
  properties: {
    color: { type: "string" },
    emissive: { type: "string", description: "Glow color; makes the object shine." },
    opacity: { type: "number", minimum: 0, maximum: 1 },
    label: { type: "string", description: "Floating name label shown above the object." },
    glow: { type: "boolean" },
  },
};

const OBJECT_FIELDS = {
  parent_id: {
    type: "string",
    description:
      "Id of an existing parent object (usually a zone). Omit for a root object.",
  },
  kind: { type: "string", enum: ["zone", "object", "portal", "marker"] },
  name: { type: "string" },
  transform: TRANSFORM_SCHEMA,
  geometry: GEOMETRY_SCHEMA,
  appearance: APPEARANCE_SCHEMA,
  content: {
    type: "object",
    description:
      "Carried content, e.g. { fragment: '...' } for a text fragment the object embodies.",
  },
  attributes: {
    type: "object",
    description: "Namespaced free-form attributes, e.g. { game: {...} }.",
  },
};

export const CREATOR_TOOLS: Anthropic.Tool[] = [
  {
    name: "query_world",
    description:
      "Return the world snapshot at higher detail. With scope_object_id, returns that subtree in full depth.",
    input_schema: {
      type: "object",
      properties: {
        scope_object_id: {
          type: "string",
          description: "Object id whose subtree to expand. Omit for the whole world.",
        },
      },
    },
  },
  {
    name: "create_object",
    description:
      "Create one object in the world. For several objects, prefer create_objects.",
    input_schema: {
      type: "object",
      properties: OBJECT_FIELDS,
      required: ["name"],
    },
  },
  {
    name: "create_objects",
    description:
      "Create many objects in one statement (one realtime burst — the whole ring of stones appears at once). Objects may parent onto existing objects only; to nest new structure, create zones first, then their contents in a second call.",
    input_schema: {
      type: "object",
      properties: {
        objects: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: OBJECT_FIELDS,
            required: ["name"],
          },
        },
      },
      required: ["objects"],
    },
  },
  {
    name: "update_object",
    description:
      "Partially update an object. Provided fields replace the stored value (transform merges per-component: sending only p keeps r and s).",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        patch: {
          type: "object",
          properties: {
            name: { type: "string" },
            transform: TRANSFORM_SCHEMA,
            geometry: GEOMETRY_SCHEMA,
            appearance: APPEARANCE_SCHEMA,
            content: { type: "object" },
            attributes: { type: "object" },
          },
        },
      },
      required: ["id", "patch"],
    },
  },
  {
    name: "remove_object",
    description: "Remove an object. Its children are removed with it.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "set_skybox",
    description:
      `Set the world's sky. Pick a preset (${Object.keys(SKYBOX_PRESETS).join(", ")}) or give a three-color gradient. Generation from a text prompt arrives in a later phase; when asked for a described sky, choose the closest preset or compose a gradient.`,
    input_schema: {
      type: "object",
      properties: {
        preset: { type: "string", enum: Object.keys(SKYBOX_PRESETS) },
        gradient: {
          type: "object",
          properties: {
            top: { type: "string" },
            horizon: { type: "string" },
            bottom: { type: "string" },
          },
          required: ["top", "horizon", "bottom"],
        },
      },
    },
  },
];
