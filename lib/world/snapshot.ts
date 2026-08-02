import type { Transform, WorldObject } from "./types";

// The compact world snapshot the creator agent reads: a nested outline with
// id, kind, name, rounded transform, geometry type, and a one-line content
// hint. Capped by character budget (~4 chars per token); past the cap it
// collapses to a zone-by-zone summary and the agent calls query_world for
// detail.

const CHAR_BUDGET = 16000;

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function describeTransform(t: Transform): string {
  const p = t.p.map(round).join(",");
  const parts = [`@(${p})`];
  if (t.r.some((v) => v !== 0)) parts.push(`r(${t.r.map(round).join(",")})`);
  if (t.s.some((v) => v !== 1)) parts.push(`s(${t.s.map(round).join(",")})`);
  return parts.join(" ");
}

function contentHint(o: WorldObject): string {
  const fragment = o.content?.fragment;
  if (typeof fragment === "string" && fragment.length > 0) {
    const line = fragment.replace(/\s+/g, " ").slice(0, 80);
    return ` — "${line}${fragment.length > 80 ? "…" : ""}"`;
  }
  return "";
}

function line(o: WorldObject, depth: number): string {
  const geom =
    o.geometry.type === "gltf"
      ? `gltf:${o.geometry.asset_url ?? "?"}`
      : o.geometry.type;
  return (
    "  ".repeat(depth) +
    `- [${o.id}] ${o.kind} "${o.name}" ${describeTransform(o.transform)} ` +
    `${geom}${contentHint(o)}`
  );
}

export function buildSnapshot(
  objects: WorldObject[],
  options: { rootId?: string; charBudget?: number } = {}
): string {
  const budget = options.charBudget ?? CHAR_BUDGET;
  if (objects.length === 0) {
    return "The world is empty: a ground plane awaiting its first object.";
  }

  const byParent = new Map<string | null, WorldObject[]>();
  for (const o of objects) {
    const key = o.parent_id ?? null;
    const list = byParent.get(key) ?? [];
    list.push(o);
    byParent.set(key, list);
  }

  const lines: string[] = [];
  const walk = (parentId: string | null, depth: number, maxDepth: number) => {
    for (const o of byParent.get(parentId) ?? []) {
      lines.push(line(o, depth));
      const children = byParent.get(o.id) ?? [];
      if (children.length > 0) {
        if (depth + 1 <= maxDepth) {
          walk(o.id, depth + 1, maxDepth);
        } else {
          lines.push(
            "  ".repeat(depth + 1) +
              `… ${children.length} children (query_world with scope_object_id="${o.id}" for detail)`
          );
        }
      }
    }
  };

  // When a scope is given, the subtree renders at full depth (that is what
  // query_world is for); otherwise depth shrinks until the budget holds.
  const rootParent = options.rootId ?? null;
  if (options.rootId) {
    const root = objects.find((o) => o.id === options.rootId);
    if (!root) return `No object with id ${options.rootId} in this world.`;
    lines.push(line(root, 0));
    walk(root.id, 1, Infinity);
    return lines.join("\n");
  }

  for (const maxDepth of [Infinity, 2, 1, 0]) {
    lines.length = 0;
    walk(rootParent, 0, maxDepth);
    const text = lines.join("\n");
    if (text.length <= budget) return text;
  }
  return lines.join("\n").slice(0, budget);
}
