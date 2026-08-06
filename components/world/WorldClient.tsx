"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import {
  getRecentEvents,
  getWorldObjects,
  type Governance,
  type WorldDetail,
  type WorldEvent,
  type WorldObject,
} from "@/lib/world";
import {
  SupabaseSyncTransport,
  type PresenceEntry,
} from "@/lib/realtime/transport";
import { WorldCanvas, type AvatarTargets } from "./WorldCanvas";
import { NarrationFeed } from "./NarrationFeed";
import { GrantPanel } from "./GrantPanel";
import { ChatPanel } from "@/components/chat/ChatPanel";

export function WorldClient({
  world,
  initialObjects,
  initialEvents,
  gov,
  userId,
  displayName,
  handle,
}: {
  world: WorldDetail;
  initialObjects: WorldObject[];
  initialEvents: WorldEvent[];
  gov: Governance;
  userId: string;
  displayName: string;
  handle: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [objects, setObjects] = useState<Map<string, WorldObject>>(
    () => new Map(initialObjects.map((o) => [o.id, o]))
  );
  const [presence, setPresence] = useState<PresenceEntry[]>([]);
  const [events, setEvents] = useState<WorldEvent[]>(initialEvents);
  const [skybox, setSkybox] = useState<string | undefined>(world.skybox?.preset);
  const [connected, setConnected] = useState(false);
  const targets: AvatarTargets = useRef(new Map());
  const transportRef = useRef<SupabaseSyncTransport | null>(null);

  const refetch = useCallback(async () => {
    const [objs, evs] = await Promise.all([
      getWorldObjects(supabase, world.id),
      getRecentEvents(supabase, world.id),
    ]);
    setObjects(new Map(objs.map((o) => [o.id, o])));
    setEvents(evs);
  }, [supabase, world.id]);

  useEffect(() => {
    const transport = new SupabaseSyncTransport(supabase);
    transportRef.current = transport;

    transport.onPresence((entries) => {
      setPresence(entries);
      for (const key of targets.current.keys()) {
        if (!entries.some((e) => e.user_id === key)) targets.current.delete(key);
      }
    });
    transport.onTransform((t) => {
      targets.current.set(t.u, { p: t.p, ry: t.ry });
    });
    transport.onObjectChange((change) => {
      setObjects((prev) => {
        const next = new Map(prev);
        if (change.operation === "DELETE") {
          next.delete(change.old.id);
        } else if (change.record.world_id === world.id) {
          next.set(change.record.id, change.record);
        }
        return next;
      });
    });
    transport.onEvent((event) => {
      setEvents((prev) => [...prev.slice(-99), event]);
      if (event.type === "world.skybox_set") {
        setSkybox((event.payload as { preset?: string }).preset);
      }
    });
    transport.onStatus((status) => {
      setConnected(status !== "disconnected");
      if (status === "reconnected") {
        // Broadcasts have no replay: after a rejoin the snapshot is refetched
        // so the scene is complete again (spec section 9, acceptance 4).
        refetch();
      }
    });

    transport
      .join(world.id, { user_id: userId, display_name: displayName, handle })
      .then(() => {
        setConnected(true);
        // Close the gap between the server-rendered snapshot and the moment
        // the channel started listening.
        refetch();
      })
      .catch(() => setConnected(false));

    return () => {
      transport.leave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.id, userId]);

  // Recovery is state based (spec section 9): after a sleep or disconnect the
  // client refetches the snapshot; the channel itself rejoins automatically.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refetch]);

  const handleMove = useCallback(
    (t: { p: [number, number, number]; ry: number }) => {
      transportRef.current?.sendTransform(t);
    },
    []
  );

  const spawn = useMemo(() => {
    const s = world.settings?.spawn;
    return { p: s?.p ?? ([0, 1.6, 6] as [number, number, number]), ry: s?.ry ?? 0 };
  }, [world.settings]);

  const objectList = useMemo(() => [...objects.values()], [objects]);

  return (
    <div className="world-shell">
      <div className="world-stage">
        <WorldCanvas
          objects={objectList}
          presence={presence}
          selfId={userId}
          targets={targets}
          skyboxPreset={skybox}
          spawn={spawn}
          onMove={handleMove}
        />
        <header className="world-hud">
          <div>
            <Link href="/" className="hud-back">
              ← commons
            </Link>
            <h1>{world.name}</h1>
          </div>
          <div className="hud-right">
            <span className={connected ? "hud-dot live" : "hud-dot"} />
            {presence.map((p) => (
              <span key={p.user_id} className="hud-person">
                {p.display_name}
              </span>
            ))}
          </div>
        </header>
        {gov.steward ? <GrantPanel worldId={world.id} /> : null}
        <NarrationFeed events={events} presence={presence} selfId={userId} />
        <p className="world-help">walk: WASD · look: drag · build: talk to Claude →</p>
      </div>
      <aside className="world-side">
        <ChatPanel worldSlug={world.slug} canShape={gov.shape} />
      </aside>
    </div>
  );
}
