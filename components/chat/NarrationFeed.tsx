"use client";

import { useMemo } from "react";
import type { PresenceMember } from "@/lib/realtime/transport";
import type { WorldEvent } from "@/lib/world/types";

// The narration feed: world_events rendered as short sentences, arriving live
// over the same broadcast channel as everything else.

const SHOWN = 6;

export function NarrationFeed({
  events,
  self,
  members,
}: {
  events: WorldEvent[];
  self: PresenceMember;
  members: PresenceMember[];
}) {
  const names = useMemo(() => {
    const map = new Map<string, string>();
    map.set(self.user_id, "you");
    for (const m of members) map.set(m.user_id, m.display_name);
    return map;
  }, [self, members]);

  const lines = events.slice(-SHOWN).map((event) => ({
    id: event.id,
    text: narrate(event, names),
  }));

  if (lines.length === 0) return null;

  return (
    <ol className="narration-feed" aria-live="polite">
      {lines.map((line) => (
        <li key={line.id}>{line.text}</li>
      ))}
    </ol>
  );
}

function actorOf(event: WorldEvent, names: Map<string, string>): string {
  if (event.actor_agent === "claude") return "Claude";
  if (event.actor_agent?.startsWith("soul:")) return "a soul";
  if (event.actor_agent?.startsWith("rule:")) return "the world itself";
  if (event.actor_user) return names.get(event.actor_user) ?? "someone";
  return "the node";
}

function narrate(event: WorldEvent, names: Map<string, string>): string {
  const actor = actorOf(event, names);
  const p = event.payload as {
    count?: number;
    objects?: { name?: string }[];
    name?: string;
    id?: string;
  };
  switch (event.type) {
    case "world.created":
      return `${actor} began this world`;
    case "object.created": {
      const count = p.count ?? p.objects?.length ?? 1;
      if (count === 1) {
        const name = p.objects?.[0]?.name ?? p.name ?? "something";
        return `${actor} placed ${name}`;
      }
      const names3 = (p.objects ?? [])
        .slice(0, 3)
        .map((o) => o.name)
        .filter(Boolean)
        .join(", ");
      return `${actor} placed ${count} things${names3 ? ` — ${names3}…` : ""}`;
    }
    case "object.updated":
      return `${actor} reshaped ${p.name ?? "something"}`;
    case "object.removed":
      return `${actor} removed ${p.name ?? "something"}`;
    case "world.skybox":
      return `${actor} repainted the sky`;
    default:
      return `${actor}: ${event.type}`;
  }
}
