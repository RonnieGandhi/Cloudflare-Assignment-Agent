import { z } from "zod";

export const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

async function run(env: Env, messages: ChatMessage[], options: Record<string, unknown> = {}): Promise<unknown> {
  return env.AI.run(MODEL, { messages, max_tokens: 900, ...options });
}

export async function completeText(env: Env, system: string, user: string): Promise<string> {
  const { response } = (await run(env, [
    { role: "system", content: system },
    { role: "user", content: user }
  ])) as { response?: unknown };
  if (typeof response !== "string" || !response.trim()) throw new Error("Empty model response");
  return response.trim();
}

export async function streamCompletion(env: Env, messages: ChatMessage[]) {
  return (await run(env, messages, { stream: true })) as ReadableStream<Uint8Array>;
}

/** Yields text tokens from a Workers AI server-sent event stream. */
export async function* readTokens(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    buffer += done ? "\n" : decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      const chunk = JSON.parse(data);
      const token = chunk.response ?? chunk.choices?.[0]?.delta?.content;
      if (typeof token === "string" && token) yield token;
    }
    if (done) return;
  }
}

const extractionSchema = z.object({
  title: z.string().max(120).optional(),
  severity: z.enum(["SEV1", "SEV2", "SEV3", "unknown"]).optional(),
  events: z
    .array(z.object({ time: z.string().max(40), description: z.string().min(1).max(300) }))
    .max(10)
});

const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    severity: { type: "string", enum: ["SEV1", "SEV2", "SEV3", "unknown"] },
    events: {
      type: "array",
      items: {
        type: "object",
        properties: { time: { type: "string" }, description: { type: "string" } },
        required: ["time", "description"]
      }
    }
  },
  required: ["events"]
};

export async function extractFacts(env: Env, known: string, message: string) {
  const { response } = (await run(
    env,
    [
      {
        role: "system",
        content:
          "Extract NEW incident facts from the engineer's message. Return only events that are stated in the message and not already in the known timeline. " +
          'Use the time as written, or "" if none is given. Never invent facts. Questions and small talk produce no events. ' +
          "Set title and severity only if the message supports them.\n\nKnown timeline:\n" +
          (known || "(empty)")
      },
      { role: "user", content: message }
    ],
    { temperature: 0, response_format: { type: "json_schema", json_schema: EXTRACTION_JSON_SCHEMA } }
  )) as { response?: unknown };
  return extractionSchema.parse(typeof response === "string" ? JSON.parse(response) : response);
}
