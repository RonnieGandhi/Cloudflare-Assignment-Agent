import { z } from "zod";

export const CHAT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const EMBEDDING_MODEL = "@cf/baai/bge-base-en-v1.5";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

async function run(env: Env, messages: ChatMessage[], options: Record<string, unknown> = {}): Promise<unknown> {
  return env.AI.run(CHAT_MODEL, { messages, max_tokens: 900, ...options });
}

const prompt = (system: string, user: string): ChatMessage[] => [
  { role: "system", content: system },
  { role: "user", content: user }
];

export async function completeText(env: Env, system: string, user: string): Promise<string> {
  const { response } = (await run(env, prompt(system, user))) as { response?: unknown };
  if (typeof response !== "string" || !response.trim()) throw new Error("Empty model response");
  return response.trim();
}

/** Asks for JSON matching `schema`, then validates it: model output is never trusted as-is. */
export async function completeJson<T>(
  env: Env,
  schema: z.ZodType<T>,
  system: string,
  user: string,
  maxTokens = 900
): Promise<T> {
  const { $schema: _, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  const { response } = (await run(env, prompt(system, user), {
    temperature: 0,
    max_tokens: maxTokens,
    response_format: { type: "json_schema", json_schema: jsonSchema }
  })) as { response?: unknown };
  return schema.parse(typeof response === "string" ? JSON.parse(response) : response);
}

export async function streamCompletion(env: Env, messages: ChatMessage[]) {
  return (await run(env, messages, { stream: true })) as ReadableStream<Uint8Array>;
}

export async function embed(env: Env, texts: string[]): Promise<number[][]> {
  const { data } = (await env.AI.run(EMBEDDING_MODEL, { text: texts })) as { data?: number[][] };
  if (!data || data.length !== texts.length) throw new Error("Embedding request failed");
  return data;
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
