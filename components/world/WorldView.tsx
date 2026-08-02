"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { listObjects, listRecentEvents } from "@/lib/world";
import {
  SupabaseWorldChannel,
  type PresenceMember,
  type TransformMessage,
} from "@/lib/realtime/transport";
import type { Vec3, WorldEvent, WorldFull, WorldObject } from "@/lib/world/types";
import { WorldCanvas } from "./WorldCanvas";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { NarrationFeed } from "@/components/chat/NarrationFeed";

// The world page's client heart: holds the scene graph state, the realtime
// channel, presence, and the chat panel. The scene is state based — on any
// reconnect it refetches the snapshot rather than replaying messages.

export type RemoteTransform = { p: Vec3; ry: number; receivedAt: number };

export function WorldView({
  world,
  self,
  initialObjects,
  initialEvents,
}: {
  world: WorldFull;
  self: PresenceMember;
  initialObjects: WorldObject[];
  initialEvents: WorldEvent[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const [objects, setObjects] = useState<Record<string, WorldObject>>(() =>
    Object.fromEntries(initialObjects.map((o) => [o.id, o]))
  );
  const [skybox, setSkybox] = useState(world.skybox);
  const [events, setEvents] = useState<WorldEvent[]>(initialEvents);
  const [members, setMembers] = useState<PresenceMember[]>([]);
  const [connection, setConnection] = useState<"connecting" | "live" | "lost">(
    "connecting"
  );

  // Remote avatar movement lives in a ref: it updates at up to 10Hz per mover
  // and is consumed by the render loop, not by React.
  const remoteTransforms = useRef<Map<string, RemoteTransform>>(new Map());
  const channelRef = useRef<SupabaseWorldChannel | null>(null);

  const resync = useCallback(async () => {
    const [freshObjects, freshEvents] = await Promise.all([
      listObjects(supabase, world.id),
      listRecentEvents(supabase, world.id),
    ]);
    setObjects(Object.fromEntries(freshObjects.map((o) => [o.id, o])));
    setEvents(freshEvents);
  }, [supabase, world.id]);

  useEffect(() => {
    const channel = new SupabaseWorldChannel(supabase, world.id, self);
    channelRef.current = channel;

    channel.onPresence(setMembers);
    channel.onTransform((t: TransformMessage) => {
      remoteTransforms.current.set(t.u, {
        p: t.p,
        ry: t.ry,
        receivedAt: performance.now(),
      });
    });
    channel.onObjectChange((change) => {
      setObjects((current) => {
        const next = { ...current };
        if (change.operation === "DELETE") {
          // Children cascade in the database; their own DELETE broadcasts
          // arrive too, so removing just this id is enough.
          delete next[change.object.id];
        } else {
          next[change.object.id] = change.object as WorldObject;
        }
        return next;
      });
    });
    channel.onWorldEvent((event) => {
      if (event.type === "world.skybox") {
        const payload = event.payload as { skybox?: WorldFull["skybox"] };
        if (payload.skybox) setSkybox(payload.skybox);
      }
      setEvents((current) => [...current.slice(-99), event]);
    });
    channel.onResync(() => {
      void resync();
    });

    channel
      .join()
      .then(() => setConnection("live"))
      .catch(() => setConnection("lost"));

    return () => {
      channel.leave();
      channelRef.current = null;
    };
  }, [supabase, world.id, self, resync]);

  const sendTransform = useCallback(
    (p: Vec3, ry: number) => {
      channelRef.current?.sendTransform({ u: self.user_id, p, ry });
    },
    [self.user_id]
  );

  const objectList = useMemo(() => Object.values(objects), [objects]);

  return (
    <div className="world-page">
      <WorldCanvas
        world={world}
        skybox={skybox}
        objects={objectList}
        members={members}
        remoteTransforms={remoteTransforms}
        sendTransform={sendTransform}
      />

      <header className="world-hud-top">
        <Link href="/" className="button quiet">
          ← the commons
        </Link>
        <h1>{world.name}</h1>
        <div className="presence">
          <span className={`connection ${connection}`} title={connection} />
          <span>
            {members.length + 1} here
            {members.length > 0
              ? `: you, ${members.map((m) => m.display_name).join(", ")}`
              : ""}
          </span>
        </div>
      </header>

      <NarrationFeed events={events} self={self} members={members} />

      <aside className="world-chat">
        <ChatPanel worldId={world.id} />
      </aside>
    </div>
  );
}
