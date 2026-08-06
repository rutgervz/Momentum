"use client";

import { useEffect, useRef } from "react";
import type { WorldEvent } from "@/lib/world";
import type { PresenceEntry } from "@/lib/realtime/transport";

// The narration feed (spec section 9, point 4): world_events broadcasts become
// lines like "Claude placed seven standing stones".

function actorName(
  event: WorldEvent,
  presence: PresenceEntry[],
  selfId: string
): string {
  if (event.actor_agent === "claude") return "Claude";
  if (event.actor_agent?.startsWith("soul:")) return "a soul";
  if (event.actor_user === selfId) return "You";
  const known = presence.find((p) => p.user_id === event.actor_user);
  return known?.display_name ?? "Someone";
}

function narrate(
  event: WorldEvent,
  presence: PresenceEntry[],
  selfId: string
): string | null {
  const who = actorName(event, presence, selfId);
  const p = event.payload as { name?: string; preset?: string };
  switch (event.type) {
    case "world.created":
      return `${p.name ?? "This world"} began.`;
    case "object.created":
      return `${who} placed ${p.name ?? "something"}.`;
    case "object.updated":
      return `${who} reshaped ${p.name ?? "something"}.`;
    case "object.removed":
      return `${who} removed ${p.name ?? "something"}.`;
    case "world.skybox_set":
      return `${who} turned the sky to ${p.preset ?? "something new"}.`;
    default:
      return null;
  }
}

export function NarrationFeed({
  events,
  presence,
  selfId,
}: {
  events: WorldEvent[];
  presence: PresenceEntry[];
  selfId: string;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const lines = events
    .map((e) => ({ id: e.id, text: narrate(e, presence, selfId) }))
    .filter((l): l is { id: number; text: string } => l.text !== null)
    .slice(-14);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length]);

  if (lines.length === 0) return null;

  return (
    <div className="narration">
      {lines.map((line) => (
        <p key={line.id}>{line.text}</p>
      ))}
      <div ref={endRef} />
    </div>
  );
}
