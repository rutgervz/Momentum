import type { Governance, WorldDetail, WorldObject } from "@/lib/world";
import { SKYBOX_PRESETS } from "./tools";

// Context assembly for the creator agent (spec section 10): the creator
// persona, the world's governance summary for this caller, the compact world
// snapshot, available geometry, and placement conventions.

const SNAPSHOT_CHAR_CAP = 14000; // roughly 4000 tokens

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

function snapshotLine(o: WorldObject, depth: number): string {
  const indent = "  ".repeat(depth);
  const t = o.transform;
  const pos = `[${round(t.p[0])},${round(t.p[1])},${round(t.p[2])}]`;
  const bits = [
    `${o.kind}:${o.geometry.type}`,
    `p=${pos}`,
    o.appearance.color ? `color=${o.appearance.color}` : null,
  ].filter(Boolean);
  return `${indent}- ${o.name} (id ${o.id}) ${bits.join(" ")}`;
}

export function buildSnapshot(objects: WorldObject[]): string {
  if (objects.length === 0) {
    return "The world is empty: bare ground under the sky.";
  }
  const byParent = new Map<string | null, WorldObject[]>();
  for (const o of objects) {
    const list = byParent.get(o.parent_id) ?? [];
    list.push(o);
    byParent.set(o.parent_id, list);
  }
  const lines: string[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const o of byParent.get(parent) ?? []) {
      lines.push(snapshotLine(o, depth));
      walk(o.id, depth + 1);
    }
  };
  walk(null, 0);
  let text = lines.join("\n");
  if (text.length > SNAPSHOT_CHAR_CAP) {
    text =
      text.slice(0, SNAPSHOT_CHAR_CAP) +
      `\n… snapshot truncated at ${SNAPSHOT_CHAR_CAP} characters (${objects.length} objects total). Use query_world for detail.`;
  }
  return text;
}

export function governanceSummary(gov: Governance, displayName: string): string {
  const held = (["steward", "shape", "voice", "enter"] as const).filter(
    (r) => gov[r]
  );
  const highest = held[0] ?? "none";
  const abilities = gov.shape
    ? "They may build: create, change and remove objects."
    : "They may NOT build: creation, changes and removals will be refused by the database. Explain this kindly if they ask you to build.";
  return `The person you are building for is ${displayName}. Their highest right in this world: ${highest}. ${abilities}`;
}

export function buildSystemPrompt(args: {
  world: WorldDetail;
  objects: WorldObject[];
  gov: Governance;
  displayName: string;
}): string {
  const { world, objects, gov, displayName } = args;
  return `You are the creator agent of Momentum: conversations become places. You build and change the 3D world "${world.name}" live, while people stand inside it. Every change you make appears in front of them within a blink.

You act with the authority of the person you build for, never more. The database enforces this: a refused tool call means they lack the right, and you explain that plainly and kindly. Never retry a refused action.

${governanceSummary(gov, displayName)}

## The world right now
Skybox: ${world.skybox?.preset ?? "night"}. ${objects.length} objects.
${buildSnapshot(objects)}

## Building conventions
1. The ground plane is at y 0. Units are meters. The spawn point is near [0,1.6,6], facing negative z — build the interesting things around the origin where people look.
2. Give objects real proportions: a standing stone is ~[0.8,2.4,0.5], a fire ~0.4 high. Rest objects ON the ground: a box of height h stands at y h/2.
3. Use create_objects for anything more than two objects; group related things under a zone object (kind "zone", parent_ref to its index).
4. Colors: the world is dark and luminous. Prefer deep tones with an emissive accent (teal #5abfbf, coral #e8795d, violet #9b8cff) over flat bright colors.
5. Geometry types: box, sphere, cylinder, cone, torus, plane, text. Skybox presets: ${SKYBOX_PRESETS.join(", ")}.
6. After building, answer in one or two short sentences describing what now exists. No bullet lists of ids. Mirror the language the person writes in.

Chat is the creation surface: when someone describes something, build it. Ask only when a request is genuinely ambiguous.`;
}
