// Scripted, deterministic stand-in for Workers AI, used by tests and `npm run dev:mock`.
// Markers such as [[fail-extraction]] in a message force the failure paths.

type Input = {
  text?: string[];
  messages?: { content: string }[];
  stream?: boolean;
  response_format?: { json_schema: { properties: Record<string, unknown> } };
};

/** Bag-of-words hashing: texts that share words get similar vectors. */
function embedding(text: string) {
  const vector = new Array<number>(128).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    vector[hash % vector.length] += 1;
  }
  return vector;
}

function json(input: Input, last: string) {
  const fields = input.response_format!.json_schema.properties;
  if ("events" in fields) {
    if (last.includes("[[fail-extraction]]")) return "not json";
    const events = last.trim().endsWith("?")
      ? []
      : [{ time: last.match(/\b\d{1,2}:\d{2}\b/)?.[0] ?? "", description: last.slice(0, 300) }];
    return { title: "Checkout errors", severity: last.match(/SEV[123]/)?.[0] ?? "SEV2", events };
  }
  if ("unsupportedClaims" in fields) {
    return { unsupportedClaims: last.includes("[[unsupported]]") ? ["The database was corrupted"] : [] };
  }
  const instructions = last.split("Instructions:\n")[1];
  return {
    summary: `[mock] Revised using: ${instructions}`,
    rootCause: "[mock] Revised root cause.",
    actionItems: "[mock] Revised actions."
  };
}

export const mockAI = {
  async run(_model: string, input: Input) {
    if (input.text) return { data: input.text.map(embedding) };
    const last = input.messages!.at(-1)!.content;
    if (input.response_format) return { response: json(input, last) };
    if (input.stream) {
      const body = ["[mock] Noted. ", "What changed just before this?"]
        .map((response) => `data: ${JSON.stringify({ response })}\n\n`)
        .join("");
      const stream = new Response(body + "data: [DONE]\n\n").body!;
      if (!last.includes("[[slow]]")) return stream;
      await new Promise((resolve) => setTimeout(resolve, 8000));
      return stream;
    }
    return { response: `[mock] ${input.messages![0].content.split(".")[0]}.` };
  }
};
