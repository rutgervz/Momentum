"use client";

import { useEffect, useRef, useState } from "react";

// The creation surface: chat with the creator agent. Text streams in over SSE;
// tool calls appear as small chips while Claude builds.

type Entry = {
  id: number;
  kind: "user" | "assistant" | "tool" | "refusal" | "error";
  text: string;
};

let nextId = 1;

export function ChatPanel({
  worldSlug,
  canShape,
}: {
  worldSlug: string;
  canShape: boolean;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const conversationRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [entries]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  function append(kind: Entry["kind"], text: string): number {
    const id = nextId++;
    setEntries((prev) => [...prev, { id, kind, text }]);
    return id;
  }

  function appendDelta(id: number, delta: string) {
    setEntries((prev) =>
      prev.map((e) => (e.id === id ? { ...e, text: e.text + delta } : e))
    );
  }

  async function send() {
    const message = input.trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);
    append("user", message);
    let assistantId: number | null = null;

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          world_slug: worldSlug,
          conversation_id: conversationRef.current,
          message,
        }),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        append("error", detail?.error ?? "The creator agent is unreachable.");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          let event: Record<string, unknown>;
          try {
            event = JSON.parse(line.slice(6)) as Record<string, unknown>;
          } catch {
            continue;
          }
          switch (event.type) {
            case "meta":
              conversationRef.current = String(event.conversation_id ?? "") || null;
              break;
            case "text":
              if (assistantId === null) assistantId = append("assistant", "");
              appendDelta(assistantId, String(event.delta ?? ""));
              break;
            case "tool":
              append("tool", String(event.name ?? "tool"));
              assistantId = null;
              break;
            case "tool_refused":
              append("refusal", `${String(event.name ?? "tool")} was refused`);
              break;
            case "error":
              append("error", String(event.message ?? "Something went wrong."));
              break;
          }
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        append("error", "The connection to the creator agent broke.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat-panel">
      <header className="chat-head">
        <h2>Claude</h2>
        <p>{canShape ? "Describe, and it becomes." : "You can talk; shaping needs a grant."}</p>
      </header>
      <div className="chat-scroll">
        {entries.length === 0 ? (
          <p className="chat-empty">
            Chat is the creation surface. Try: “a ring of seven standing stones
            with a fire in the middle.”
          </p>
        ) : null}
        {entries.map((entry) =>
          entry.kind === "tool" ? (
            <span key={entry.id} className="chat-chip">
              ⚒ {entry.text}
            </span>
          ) : entry.kind === "refusal" ? (
            <span key={entry.id} className="chat-chip refused">
              ⛔ {entry.text}
            </span>
          ) : (
            <p key={entry.id} className={`chat-msg ${entry.kind}`}>
              {entry.text}
            </p>
          )
        )}
        {busy ? <p className="chat-busy">…</p> : null}
        <div ref={endRef} />
      </div>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          type="text"
          value={input}
          placeholder="Describe a world…"
          aria-label="Message to Claude"
          onChange={(e) => setInput(e.target.value)}
          disabled={busy}
        />
        <button type="submit" className="button primary" disabled={busy || !input.trim()}>
          {busy ? "Building…" : "Send"}
        </button>
      </form>
    </div>
  );
}
