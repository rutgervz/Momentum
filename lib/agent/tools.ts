import type Anthropic from "@anthropic-ai/sdk";

// Creator agent tools 1 through 6 (spec section 10). The full JSON Schemas
// live here; execution happens in lib/agent/executor.ts through lib/world,
// on the caller's own JWT.

const transformSchema = {
  type: "object" as const,
  description:
    "Position p [x,y,z] in meters (ground plane at y 0), rotation r [x,y,z] in radians, scale s [x,y,z].",
  properties: {
    p: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
    r: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
    s: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
  },
};

const geometrySchema = {
  type: "object" as const,
  description: "Shape of the object.",
  properties: {
    type: {
      type: "string",
      enum: ["box", "sphere", "cylinder", "cone", "torus", "plane", "text"],
    },
    text: {
      type: "string",
      description: "For type 'text': the text to render in the world.",
    },
  },
  required: ["type"],
};

const appearanceSchema = {
  type: "object" as const,
  description: "Visual appearance.",
  properties: {
    color: { type: "string", description: "Hex color, e.g. #5abfbf" },
    emissive: { type: "string", description: "Hex glow color" },
    opacity: { type: "number", description: "0 to 1" },
    label: { type: "string", description: "Floating name label shown above the object" },
    glow: { type: "boolean" },
  },
};

const objectInputSchema = {
  type: "object" as const,
  properties: {
    parent_id: {
      type: "string",
      description: "Id of an existing parent object (omit for a root object).",
    },
    parent_ref: {
      type: "number",
      description:
        "Index of an EARLIER object in this same batch to use as parent (batch creation only).",
    },
    kind: { type: "string", enum: ["zone", "object", "portal", "marker"] },
    name: { type: "string" },
    transform: transformSchema,
    geometry: geometrySchema,
    appearance: appearanceSchema,
    content: {
      type: "object",
      description: "Carried content, e.g. { fragment: '...' }.",
    },
  },
  required: ["name"],
};

export const SKYBOX_PRESETS = ["night", "dawn", "dusk", "void", "sea"] as const;

export const AGENT_TOOLS: Anthropic.Tool[] = [
  {
    name: "query_world",
    description:
      "Return the current object tree of this world at full detail, optionally scoped to the subtree under one object. Use when the compact snapshot in your context is not enough.",
    input_schema: {
      type: "object",
      properties: {
        scope_object_id: {
          type: "string",
          description: "Only return this object and its descendants.",
        },
      },
    },
  },
  {
    name: "create_object",
    description:
      "Create one object in the world. For more than two objects, prefer create_objects.",
    input_schema: objectInputSchema,
  },
  {
    name: "create_objects",
    description:
      "Create a batch of objects in one statement. Entries may parent to earlier entries in the same batch via parent_ref (their index).",
    input_schema: {
      type: "object",
      properties: {
        objects: { type: "array", items: objectInputSchema },
      },
      required: ["objects"],
    },
  },
  {
    name: "update_object",
    description:
      "Partially update one object: name, transform, geometry, appearance, or content. Only include the fields you change.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        patch: {
          type: "object",
          properties: {
            name: { type: "string" },
            transform: transformSchema,
            geometry: geometrySchema,
            appearance: appearanceSchema,
            content: { type: "object" },
          },
        },
      },
      required: ["id", "patch"],
    },
  },
  {
    name: "remove_object",
    description: "Remove one object (and its children) from the world.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "set_skybox",
    description:
      "Set the world's sky to one of the preset atmospheres. Requires the Steward right on the world.",
    input_schema: {
      type: "object",
      properties: {
        preset: { type: "string", enum: [...SKYBOX_PRESETS] },
      },
      required: ["preset"],
    },
  },
];
