import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { Vec3, WorldEvent, WorldObject } from "@/lib/world/types";

// All movement and presence traffic goes through this one small interface
// (spec section 9.1). Today it is a Supabase Realtime channel; at roughly 25+
// simultaneous movers the hot path moves to a dedicated sync worker behind
// the same interface. Postgres stays the source of truth either way.

export type PresenceMember = {
  user_id: string;
  display_name: string;
  image_url?: string;
};

// Flat, quantized movement payload: position plus yaw. Ephemeral, never
// written to the database.
export type TransformMessage = {
  u: string; // user_id
  p: Vec3;
  ry: number;
};

export interface SyncTransport {
  join(): Promise<void>;
  leave(): void;
  sendTransform(t: TransformMessage): void;
  onTransform(cb: (t: TransformMessage) => void): void;
  onPresence(cb: (members: PresenceMember[]) => void): void;
}

export type ObjectChange =
  | { operation: "INSERT" | "UPDATE"; object: WorldObject }
  | { operation: "DELETE"; object: { id: string } };

const SEND_MIN_INTERVAL_MS = 100; // at most 10 transforms per second

function quantize(n: number): number {
  return Math.round(n * 100) / 100;
}

type BroadcastChange = {
  operation: "INSERT" | "UPDATE" | "DELETE";
  table: string;
  record: Record<string, unknown> | null;
  old_record: Record<string, unknown> | null;
};

// The Supabase implementation of SyncTransport, which also carries the two
// database-broadcast streams every client applies: object mutations (scene
// graph changes) and world events (the narration feed).
export class SupabaseWorldChannel implements SyncTransport {
  private channel: RealtimeChannel | null = null;
  private lastSend = 0;
  private transformCb: ((t: TransformMessage) => void) | null = null;
  private presenceCb: ((members: PresenceMember[]) => void) | null = null;
  private objectCb: ((change: ObjectChange) => void) | null = null;
  private eventCb: ((event: WorldEvent) => void) | null = null;
  private resyncCb: (() => void) | null = null;
  private subscribedOnce = false;

  constructor(
    private supabase: SupabaseClient,
    private worldId: string,
    private self: PresenceMember
  ) {}

  onTransform(cb: (t: TransformMessage) => void): void {
    this.transformCb = cb;
  }
  onPresence(cb: (members: PresenceMember[]) => void): void {
    this.presenceCb = cb;
  }
  onObjectChange(cb: (change: ObjectChange) => void): void {
    this.objectCb = cb;
  }
  onWorldEvent(cb: (event: WorldEvent) => void): void {
    this.eventCb = cb;
  }
  // Fires on every re-subscribe after the first: the scene is state based, so
  // the client refetches the snapshot instead of replaying missed messages.
  onResync(cb: () => void): void {
    this.resyncCb = cb;
  }

  async join(): Promise<void> {
    // Private channel: RLS on realtime.messages requires Enter on the world
    // for both receiving and sending.
    await this.supabase.realtime.setAuth();

    const channel = this.supabase.channel(`world:${this.worldId}`, {
      config: {
        private: true,
        broadcast: { self: false },
        presence: { key: this.self.user_id },
      },
    });

    channel.on("presence", { event: "sync" }, () => {
      const state = channel.presenceState<PresenceMember>();
      const members = Object.values(state)
        .flat()
        .filter((m) => m.user_id && m.user_id !== this.self.user_id);
      this.presenceCb?.(members);
    });

    channel.on("broadcast", { event: "transform" }, ({ payload }) => {
      const t = payload as TransformMessage;
      if (t.u !== this.self.user_id) this.transformCb?.(t);
    });

    const handleChange = ({ payload }: { payload: unknown }) => {
      const change = payload as BroadcastChange;
      if (change.table === "objects") {
        if (change.operation === "DELETE") {
          const old = change.old_record as { id?: string } | null;
          if (old?.id) this.objectCb?.({ operation: "DELETE", object: { id: old.id } });
        } else if (change.record) {
          this.objectCb?.({
            operation: change.operation as "INSERT" | "UPDATE",
            object: change.record as unknown as WorldObject,
          });
        }
      } else if (change.table === "world_events" && change.record) {
        this.eventCb?.(change.record as unknown as WorldEvent);
      }
    };
    channel.on("broadcast", { event: "INSERT" }, handleChange);
    channel.on("broadcast", { event: "UPDATE" }, handleChange);
    channel.on("broadcast", { event: "DELETE" }, handleChange);

    await new Promise<void>((resolve, reject) => {
      channel.subscribe(async (status, err) => {
        if (status === "SUBSCRIBED") {
          await channel.track(this.self);
          if (this.subscribedOnce) {
            this.resyncCb?.();
          }
          this.subscribedOnce = true;
          resolve();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reject(err ?? new Error(`world channel ${status}`));
        }
      });
    });

    this.channel = channel;
  }

  leave(): void {
    if (this.channel) {
      this.supabase.removeChannel(this.channel);
      this.channel = null;
    }
  }

  // Movement hygiene is enforced here, not trusted to callers: at most 10
  // messages per second, quantized to two decimals. Callers additionally send
  // only while actually moving.
  sendTransform(t: TransformMessage): void {
    const now = Date.now();
    if (!this.channel || now - this.lastSend < SEND_MIN_INTERVAL_MS) return;
    this.lastSend = now;
    this.channel.send({
      type: "broadcast",
      event: "transform",
      payload: {
        u: t.u,
        p: [quantize(t.p[0]), quantize(t.p[1]), quantize(t.p[2])],
        ry: quantize(t.ry),
      },
    });
  }
}
