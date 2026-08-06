import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { WorldEvent, WorldObject } from "@/lib/world";

// The exit ramp (spec section 9.1): all movement and presence traffic goes
// through this one interface. The default implementation is a Supabase
// Realtime channel; when a world sustains ~25+ simultaneous movers, a
// dedicated stateful worker takes over behind the same interface. No schema
// change, no client rewrite, one adapter swap.

export type AvatarTransform = {
  u: string; // user id
  p: [number, number, number];
  ry: number; // yaw in radians
};

export type PresenceEntry = {
  user_id: string;
  display_name: string;
  handle: string;
};

export type ObjectChange =
  | { operation: "INSERT" | "UPDATE"; record: WorldObject }
  | { operation: "DELETE"; old: { id: string } };

export type ConnectionStatus = "connected" | "reconnected" | "disconnected";

export interface SyncTransport {
  join(worldId: string, self: PresenceEntry): Promise<void>;
  leave(): Promise<void>;
  sendTransform(t: Omit<AvatarTransform, "u">): void;
  onTransform(cb: (t: AvatarTransform) => void): void;
  onPresence(cb: (entries: PresenceEntry[]) => void): void;
  onObjectChange(cb: (change: ObjectChange) => void): void;
  onEvent(cb: (event: WorldEvent) => void): void;
  onStatus(cb: (status: ConnectionStatus) => void): void;
}

const SEND_INTERVAL_MS = 100; // at most 10 transforms per second (spec section 9)

function quantize(n: number): number {
  return Math.round(n * 100) / 100;
}

type DbChangePayload = {
  operation?: string;
  table?: string;
  record?: Record<string, unknown>;
  old_record?: Record<string, unknown>;
};

export class SupabaseSyncTransport implements SyncTransport {
  private supabase: SupabaseClient;
  private channel: RealtimeChannel | null = null;
  private self: PresenceEntry | null = null;
  private transformCb: ((t: AvatarTransform) => void) | null = null;
  private presenceCb: ((entries: PresenceEntry[]) => void) | null = null;
  private objectCb: ((change: ObjectChange) => void) | null = null;
  private eventCb: ((event: WorldEvent) => void) | null = null;
  private statusCb: ((status: ConnectionStatus) => void) | null = null;
  private closed = false;
  private lastSentAt = 0;
  private lastSent: { p: [number, number, number]; ry: number } | null = null;
  private pending: { p: [number, number, number]; ry: number } | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async join(worldId: string, self: PresenceEntry): Promise<void> {
    this.self = self;
    // Private channels are authorized through RLS on realtime.messages;
    // the realtime connection needs the caller's JWT before subscribing.
    const {
      data: { session },
    } = await this.supabase.auth.getSession();
    await this.supabase.realtime.setAuth(session?.access_token);

    const channel = this.supabase.channel(`world:${worldId}`, {
      config: {
        private: true,
        broadcast: { self: false, ack: false },
        presence: { key: self.user_id },
      },
    });

    channel.on("presence", { event: "sync" }, () => {
      if (!this.presenceCb) return;
      const state = channel.presenceState<PresenceEntry>();
      const entries = Object.values(state)
        .map((metas) => metas[0])
        .filter((m): m is PresenceEntry & { presence_ref: string } => Boolean(m));
      this.presenceCb(
        entries.map(({ user_id, display_name, handle }) => ({
          user_id,
          display_name,
          handle,
        }))
      );
    });

    channel.on("broadcast", { event: "transform" }, ({ payload }) => {
      if (this.transformCb && payload && payload.u !== this.self?.user_id) {
        this.transformCb(payload as AvatarTransform);
      }
    });

    // When someone new joins they have missed every earlier transform; each
    // present client answers with one position so idle avatars appear in place.
    channel.on("presence", { event: "join" }, ({ key }) => {
      if (key !== this.self?.user_id) this.nudge();
    });

    // Database mutations arrive via realtime.broadcast_changes triggers with
    // the operation as the event name (spec section 9, point 3).
    for (const operation of ["INSERT", "UPDATE", "DELETE"] as const) {
      channel.on("broadcast", { event: operation }, ({ payload }) => {
        this.handleDbChange(operation, payload as DbChangePayload);
      });
    }

    // Assign before subscribing so an unmount during the async join can still
    // tear the channel down through leave().
    this.channel = channel;
    if (this.closed) {
      await this.supabase.removeChannel(channel);
      this.channel = null;
      return;
    }

    let joined = false;
    await new Promise<void>((resolve, reject) => {
      channel.subscribe((status, err) => {
        if (status === "SUBSCRIBED") {
          channel.track(self);
          if (!joined) {
            joined = true;
            this.statusCb?.("connected");
            resolve();
          } else {
            // Rejoin after a drop: broadcasts have no replay, so the client
            // must refetch its snapshot (spec section 9, ordering and recovery).
            this.statusCb?.("reconnected");
            this.nudge();
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          if (!joined) {
            joined = true;
            reject(err ?? new Error(`realtime channel ${status}`));
          } else {
            this.statusCb?.("disconnected");
          }
        }
      });
    });
  }

  // Resend the last known transform, bypassing the idle dedupe — used when a
  // newcomer joins (they missed earlier broadcasts) and after a rejoin.
  private nudge() {
    if (!this.lastSent) return;
    this.pending = this.lastSent;
    this.lastSent = null;
    this.flush();
  }

  private handleDbChange(
    operation: "INSERT" | "UPDATE" | "DELETE",
    payload: DbChangePayload
  ) {
    const table = payload?.table;
    if (table === "objects") {
      if (!this.objectCb) return;
      if (operation === "DELETE") {
        const old = payload.old_record as { id?: string } | undefined;
        if (old?.id) this.objectCb({ operation, old: { id: old.id } });
      } else if (payload.record) {
        this.objectCb({
          operation,
          record: payload.record as unknown as WorldObject,
        });
      }
    } else if (table === "world_events" && operation === "INSERT") {
      if (this.eventCb && payload.record) {
        this.eventCb(payload.record as unknown as WorldEvent);
      }
    }
  }

  async leave(): Promise<void> {
    this.closed = true;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.channel) {
      await this.supabase.removeChannel(this.channel);
      this.channel = null;
    }
  }

  // Movement hygiene (spec section 9): quantized to two decimals, at most one
  // message per 100ms, and silent when the transform has not changed.
  sendTransform(t: { p: [number, number, number]; ry: number }): void {
    const next = {
      p: [quantize(t.p[0]), quantize(t.p[1]), quantize(t.p[2])] as [
        number,
        number,
        number,
      ],
      ry: quantize(t.ry),
    };
    if (
      this.lastSent &&
      this.lastSent.p[0] === next.p[0] &&
      this.lastSent.p[1] === next.p[1] &&
      this.lastSent.p[2] === next.p[2] &&
      this.lastSent.ry === next.ry
    ) {
      return; // idle avatars are silent
    }
    this.pending = next;
    const now = Date.now();
    const elapsed = now - this.lastSentAt;
    if (elapsed >= SEND_INTERVAL_MS) {
      this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), SEND_INTERVAL_MS - elapsed);
    }
  }

  private flush() {
    this.flushTimer = null;
    if (!this.pending || !this.channel || !this.self) return;
    this.lastSent = this.pending;
    this.lastSentAt = Date.now();
    this.channel.send({
      type: "broadcast",
      event: "transform",
      payload: { u: this.self.user_id, ...this.pending },
    });
    this.pending = null;
  }

  onTransform(cb: (t: AvatarTransform) => void): void {
    this.transformCb = cb;
  }
  onPresence(cb: (entries: PresenceEntry[]) => void): void {
    this.presenceCb = cb;
  }
  onObjectChange(cb: (change: ObjectChange) => void): void {
    this.objectCb = cb;
  }
  onEvent(cb: (event: WorldEvent) => void): void {
    this.eventCb = cb;
  }
  onStatus(cb: (status: ConnectionStatus) => void): void {
    this.statusCb = cb;
  }
}
