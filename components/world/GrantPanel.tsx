"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { grantRightByHandle } from "@/lib/world";

// Steward panel: grant someone a right on this world by their handle.
// RLS enforces that only stewards of the scope can actually do this.
export function GrantPanel({ worldId }: { worldId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [handle, setHandle] = useState("");
  const [right, setRight] = useState<"enter" | "voice" | "shape" | "steward">("enter");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function grant() {
    if (!handle.trim() || busy) return;
    setBusy(true);
    setMessage(null);
    const result = await grantRightByHandle(supabase, worldId, handle, right);
    if (result.ok) {
      setMessage(`@${result.ok.handle} now holds ${result.ok.right} here.`);
      setHandle("");
    } else {
      setMessage(result.refusal ?? result.error ?? "That did not work.");
    }
    setBusy(false);
  }

  return (
    <div className="grant-panel">
      <h2>Invite</h2>
      <div className="grant-row">
        <input
          type="text"
          placeholder="handle"
          value={handle}
          aria-label="Handle"
          onChange={(e) => setHandle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") grant();
          }}
        />
        <select
          value={right}
          aria-label="Right"
          onChange={(e) => setRight(e.target.value as typeof right)}
        >
          <option value="enter">enter</option>
          <option value="voice">voice</option>
          <option value="shape">shape</option>
          <option value="steward">steward</option>
        </select>
        <button type="button" className="button quiet" onClick={grant} disabled={busy}>
          {busy ? "…" : "Grant"}
        </button>
      </div>
      {message ? <p className="grant-message">{message}</p> : null}
    </div>
  );
}
