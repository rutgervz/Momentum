import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@/lib/supabase/server";
import { executeCreatorTool } from "@/lib/agent/executor";
import { CREATOR_TOOLS } from "@/lib/agent/tools";
import { buildSystemPrompt } from "@/lib/agent/system";
import { listObjects } from "@/lib/world";
import { buildSnapshot } from "@/lib/world/snapshot";
import type { WorldFull } from "@/lib/world/types";

// The creator agent loop (spec section 10). Authenticates the caller, builds
// context, and runs a streaming tool-use loop; every mutation goes through
// lib/world under the caller's own JWT. Text deltas stream to the chat panel
// as server-sent events.

export const maxDuration = 300;

const MAX_LOOP_TURNS = 12;
const HISTORY_LIMIT = 30;

type AgentRequest = {
  world_id?: string;
  conversation_id?: string;
  message?: string;
};

function sse(payload: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);
}

function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as AgentRequest;
  const message = body.message?.trim();
  if (!body.world_id || !message) {
    return jsonError(400, "world_id and message are required.");
  }

  const model = process.env.ANTHROPIC_MODEL_BUILDER;
  if (!model || !process.env.ANTHROPIC_API_KEY) {
    return jsonError(
      500,
      "The node is missing ANTHROPIC_API_KEY or ANTHROPIC_MODEL_BUILDER."
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return jsonError(401, "Sign in first.");

  // RLS decides whether this person can see the world at all.
  const { data: world } = await supabase
    .from("worlds")
    .select(
      "id, slug, name, description, parent_world_id, is_scenario, scenario_note, skybox, settings, visibility, entry_policy, fork_policy, soul_autonomy, created_by, created_at"
    )
    .eq("id", body.world_id)
    .maybeSingle();
  if (!world) return jsonError(404, "No such world, or no Enter right on it.");

  // Find or begin the creation conversation (object_id null = creation chat).
  let conversationId = body.conversation_id ?? null;
  if (conversationId) {
    const { data: conv } = await supabase
      .from("conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("world_id", world.id)
      .maybeSingle();
    if (!conv) conversationId = null;
  }
  if (!conversationId) {
    const { data: conv, error } = await supabase
      .from("conversations")
      .insert({ world_id: world.id, user_id: user.id })
      .select("id")
      .single();
    if (error || !conv) {
      return jsonError(403, "Could not begin a conversation in this world.");
    }
    conversationId = conv.id;
  }

  // Prior turns, oldest first, as plain text.
  const { data: priorRows } = await supabase
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT);
  const history: Anthropic.MessageParam[] = (priorRows ?? [])
    .reverse()
    .map((row) => ({
      role: row.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: String((row.content as { text?: string })?.text ?? ""),
    }))
    .filter((m) => m.content.length > 0);

  await supabase.from("messages").insert({
    conversation_id: conversationId,
    role: "user",
    content: { text: message },
  });

  // Context assembly: governance summary + compact snapshot.
  const [{ data: mayShape }, { data: maySteward }, profile, objects] =
    await Promise.all([
      supabase.rpc("has_right", {
        p_user: user.id,
        p_world: world.id,
        p_object: null,
        p_right: "shape",
      }),
      supabase.rpc("has_right", {
        p_user: user.id,
        p_world: world.id,
        p_object: null,
        p_right: "steward",
      }),
      supabase
        .from("profiles")
        .select("display_name")
        .eq("id", user.id)
        .single(),
      listObjects(supabase, world.id),
    ]);

  const system = buildSystemPrompt(
    world as WorldFull,
    profile.data?.display_name ?? "a visitor",
    { mayShape: mayShape === true, maySteward: maySteward === true },
    buildSnapshot(objects)
  );

  const anthropic = new Anthropic();
  const messages: Anthropic.MessageParam[] = [
    ...history,
    { role: "user", content: message },
  ];
  const ctx = { supabase, worldId: world.id, userId: user.id };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) =>
        controller.enqueue(sse(payload));
      let assistantText = "";
      try {
        send({ type: "conversation", id: conversationId });

        for (let turn = 0; turn < MAX_LOOP_TURNS; turn++) {
          const messageStream = anthropic.messages.stream({
            model,
            max_tokens: 8192,
            system,
            tools: CREATOR_TOOLS,
            messages,
          });
          messageStream.on("text", (delta) => {
            assistantText += delta;
            send({ type: "text", text: delta });
          });
          const final = await messageStream.finalMessage();
          messages.push({ role: "assistant", content: final.content });

          if (final.stop_reason === "pause_turn") continue;

          if (final.stop_reason === "tool_use") {
            const toolUses = final.content.filter(
              (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
            );
            const results: Anthropic.ToolResultBlockParam[] = [];
            for (const toolUse of toolUses) {
              const outcome = await executeCreatorTool(
                ctx,
                toolUse.name,
                (toolUse.input ?? {}) as Record<string, unknown>
              );
              send({
                type: "activity",
                activity: outcome.activity,
                refused: outcome.isError,
              });
              results.push({
                type: "tool_result",
                tool_use_id: toolUse.id,
                content: outcome.result,
                is_error: outcome.isError,
              });
            }
            messages.push({ role: "user", content: results });
            continue;
          }

          if (final.stop_reason === "refusal") {
            const note =
              "\n\nI had to stop there: that request tripped a safety refusal.";
            assistantText += note;
            send({ type: "text", text: note });
          }
          break;
        }

        if (assistantText.trim().length > 0) {
          await supabase.from("messages").insert({
            conversation_id: conversationId,
            role: "assistant",
            content: { text: assistantText },
          });
        }
        send({ type: "done" });
      } catch (err) {
        send({
          type: "error",
          message:
            err instanceof Error ? err.message : "The creator agent stumbled.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
