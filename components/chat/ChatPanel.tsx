"use client";

import { useEffect, useRef, useState } from "react";

// The creation surface: a chat with the creator agent. Text streams in as
// server-sent events from /api/agent; tool activity shows as small italic
// beats between paragraphs.

type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "activity"; text: string; refused: boolean }
  | { kind: "error"; text: string };

export function ChatPanel({ worldId }: { worldId: string }) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const conversationRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [items]);

  const append = (item: ChatItem) =>
    setItems((current) => [...current, item]);

  const appendAssistantDelta = (delta: string) =>
    setItems((current) => {
      const last = current[current.length - 1];
      if (last?.kind === "assistant") {
        return [
          ...current.slice(0, -1),
          { kind: "assistant", text: last.text + delta },
        ];
      }
      return [...current, { kind: "assistant", text: delta }];
    });

  async function send() {
    const message = draft.trim();
    if (!message || busy) return;
    setDraft("");
    setBusy(true);
    append({ kind: "user", text: message });

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          world_id: worldId,
          conversation_id: conversationRef.current ?? undefined,
          message,
        }),
      });

      if (!response.ok || !response.body) {
        const detail = await response.json().catch(() => null);
        append({
          kind: "error",
          text: detail?.error ?? `The agent did not answer (${response.status}).`,
        });
        return;
      }

      const reader = response.body.getReader();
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
          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(line.slice(6));
          } catch {
            continue;
          }
          switch (payload.type) {
            case "conversation":
              conversationRef.current = String(payload.id);
              break;
            case "text":
              appendAssistantDelta(String(payload.text ?? ""));
              break;
            case "activity":
              append({
                kind: "activity",
                text: String(payload.activity ?? ""),
                refused: payload.refused === true,
              });
              break;
            case "error":
              append({ kind: "error", text: String(payload.message ?? "") });
              break;
          }
        }
      }
    } catch {
      append({ kind: "error", text: "The connection to the agent broke." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat-panel">
      <div className="chat-scroll" ref={scrollRef}>
        {items.length === 0 ? (
          <p className="chat-empty">
            Describe what should exist here, and it will. Try “a ring of seven
            standing stones with a fire in the middle”.
          </p>
        ) : null}
        {items.map((item, i) => {
          if (item.kind === "activity") {
            return (
              <p key={i} className={`chat-activity${item.refused ? " refused" : ""}`}>
                {item.refused ? "✕" : "✦"} {item.text}
              </p>
            );
          }
          if (item.kind === "error") {
            return (
              <p key={i} className="chat-bubble error">
                {item.text}
              </p>
            );
          }
          return (
            <p key={i} className={`chat-bubble ${item.kind}`}>
              {item.text}
            </p>
          );
        })}
        {busy ? <p className="chat-activity">✦ …</p> : null}
      </div>
      <form
        className="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={busy ? "Claude is building…" : "Speak the world into being"}
          aria-label="Message the creator"
          disabled={busy}
        />
        <button type="submit" className="button primary" disabled={busy || !draft.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
