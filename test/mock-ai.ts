// Scripted stand-in for Workers AI, used by tests and `npm run dev:mock`.
export const mockAI = {
  async run(_model: string, input: { messages: { content: string }[]; stream?: boolean; response_format?: unknown }) {
    const last = input.messages.at(-1)!.content;
    if (input.response_format) {
      return { response: { title: "Checkout errors", severity: "SEV2", events: [{ time: "14:02", description: last.slice(0, 300) }] } };
    }
    if (input.stream) {
      const body = ["[mock] Noted. ", "What changed just before this?"]
        .map((response) => `data: ${JSON.stringify({ response })}\n\n`)
        .join("");
      return new Response(body + "data: [DONE]\n\n").body;
    }
    return { response: `[mock] ${input.messages[0].content.split(".")[0]}.` };
  }
};
