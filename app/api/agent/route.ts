import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@/lib/supabase/server";
import { buildSystemPrompt } from "@/lib/agent/context";
import { executeAgentTool } from "@/lib/agent/executor";
import { AGENT_TOOLS } from "@/lib/agent/tools";
import {
  getGovernance,
  getWorldBySlug,
  getWorldObjects,
  logWorldEvent,
} from "@/lib/world";

// The creator agent loop (spec section 10). Runs on the caller's Supabase
// JWT: RLS applies to Claude exactly as it applies to the person. The service
// role key is never used here.
export const maxDuration = 300;

const MAX_TOOL_ROUNDS = 12;

type AgentRequest = {
  world_slug: string;
  conversation_id?: string;
  message: string;
};

function sse(event: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

export async function POST(request: Request) {
  const model = process.env.ANTHROPIC_MODEL_BUILDER;
  if (!model || !process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: "ANTHROPIC_MODEL_BUILDER and ANTHROPIC_API_KEY must be configured." },
      { status: 500 }
    );
  }

  let body: AgentRequest;
  try {
    body = (await request.json()) as AgentRequest;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const message = (body.message ?? "").trim();
  if (!body.world_slug || !message) {
    return Response.json({ error: "world_slug and message are required." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: "Sign in first." }, { status: 401 });
  }

  const world = await getWorldBySlug(supabase, body.world_slug);
  if (!world) {
    return Response.json({ error: "No such world, or Enter is missing." }, { status: 404 });
  }

  const [{ data: profile }, gov, objects] = await Promise.all([
    supabase
      .from("profiles")
      .select("display_name, handle")
      .eq("id", user.id)
      .single(),
    getGovernance(supabase, world.id, user.id),
    getWorldObjects(supabase, world.id),
  ]);

  // Conversation bookkeeping (RLS: enter required to start one).
  let conversationId = body.conversation_id ?? null;
  if (!conversationId) {
    const { data: conv, error: convError } = await supabase
      .from("conversations")
      .insert({ world_id: world.id, user_id: user.id })
      .select("id")
      .single();
    if (convError) {
      return Response.json(
        { error: "Could not start a conversation here (Enter is required)." },
        { status: 403 }
      );
    }
    conversationId = conv.id as string;
  }
  await supabase.from("messages").insert({
    conversation_id: conversationId,
    role: "user",
    content: { text: message },
  });

  // Prior turns become model history (text only): the most recent 30 rows,
  // restored to chronological order so the current message is always included.
  const { data: prior } = await supabase
    .from("messages")
    .select("role, content, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(30);

  const history: Anthropic.MessageParam[] = [...(prior ?? [])]
    .reverse()
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: String((m.content as { text?: string })?.text ?? ""),
    }))
    .filter((m) => m.content.length > 0);
  // The API requires the first turn to be a user turn; truncation can leave an
  // assistant row in front.
  while (history.length > 0 && history[0].role !== "user") {
    history.shift();
  }
  const last = history[history.length - 1];
  if (!last || last.role !== "user" || last.content !== message) {
    history.push({ role: "user", content: message });
  }

  const system = buildSystemPrompt({
    world,
    objects,
    gov,
    displayName: profile?.display_name ?? "someone",
  });

  const anthropic = new Anthropic();
  const convId = conversationId;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => controller.enqueue(sse(event));
      send({ type: "meta", conversation_id: convId });
      const finalText: string[] = [];
      try {
        const turns: Anthropic.MessageParam[] = [...history];
        let exhausted = false;
        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
          const msgStream = anthropic.messages.stream({
            model,
            max_tokens: 16000,
            system,
            tools: AGENT_TOOLS,
            messages: turns,
          });
          msgStream.on("text", (delta) => {
            finalText.push(delta);
            send({ type: "text", delta });
          });
          const msg = await msgStream.finalMessage();

          if (msg.stop_reason === "pause_turn") {
            turns.push({ role: "assistant", content: msg.content });
            continue;
          }
          if (msg.stop_reason !== "tool_use") break;

          const toolUses = msg.content.filter(
            (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
          );
          turns.push({ role: "assistant", content: msg.content });

          const results: Anthropic.ToolResultBlockParam[] = [];
          for (const toolUse of toolUses) {
            send({ type: "tool", name: toolUse.name });
            const outcome = await executeAgentTool(
              supabase,
              world.id,
              toolUse.name,
              (toolUse.input ?? {}) as Record<string, unknown>
            );
            if (outcome.isError) {
              send({ type: "tool_refused", name: toolUse.name });
            }
            results.push({
              type: "tool_result",
              tool_use_id: toolUse.id,
              content: outcome.result,
              is_error: outcome.isError,
            });
          }
          turns.push({ role: "user", content: results });
          exhausted = round === MAX_TOOL_ROUNDS;
        }

        // Round budget spent while the model still wanted tools: force one
        // final text turn so what happened is explained in chat (spec §10).
        if (exhausted) {
          const closing = anthropic.messages.stream({
            model,
            max_tokens: 2000,
            system,
            tools: AGENT_TOOLS,
            tool_choice: { type: "none" },
            messages: turns,
          });
          closing.on("text", (delta) => {
            finalText.push(delta);
            send({ type: "text", delta });
          });
          await closing.finalMessage();
        }

        const text = finalText.join("");
        if (text.trim().length > 0) {
          await supabase.from("messages").insert({
            conversation_id: convId,
            role: "assistant",
            content: { text },
          });
          await logWorldEvent(
            supabase,
            world.id,
            "claude.spoke",
            { text: text.slice(0, 280) },
            "claude"
          );
        }
        send({ type: "done" });
      } catch (err) {
        send({
          type: "error",
          message:
            err instanceof Anthropic.APIError
              ? `The creator agent stumbled (${err.status}).`
              : "The creator agent stumbled.",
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
