import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { readTokens } from "../src/llm";
import type { IncidentState } from "../src/types";

async function open(id: string) {
  const res = await exports.default.fetch(`http://x/agents/incident-agent/${id}`, {
    headers: { Upgrade: "websocket" }
  });
  const socket = res.webSocket!;
  const messages: any[] = [];
  socket.addEventListener("message", (e) => {
    messages.push(JSON.parse(e.data as string));
  });
  socket.accept();
  return {
    messages,
    send: (m: object) => socket.send(JSON.stringify(m)),
    state: () => messages.filter((m) => m.type === "cf_agent_state").at(-1)?.state as IncidentState,
    until: (check: () => void) => vi.waitFor(check, { timeout: 15000, interval: 50 }),
    close: () => socket.close()
  };
}

const sseStream = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
      controller.close();
    }
  });

describe("readTokens", () => {
  it("handles events split across chunks and both payload shapes", async () => {
    const stream = sseStream([
      'data: {"resp',
      'onse":"a"}\n\ndata: {"choices":[{"delta":{"content":"b"}}]}\n\n',
      "data: [DONE]\n\n"
    ]);
    let out = "";
    for await (const token of readTokens(stream)) out += token;
    expect(out).toBe("ab");
  });
});

describe("incident flow", () => {
  it("chats, remembers, drafts, and publishes after approval", async () => {
    const a = await open("flow");
    a.send({ type: "chat", text: "14:02 checkout returns 500" });
    await a.until(() => expect(a.messages.some((m) => m.type === "reply_end")).toBe(true));
    expect(a.state().severity).toBe("SEV2");
    expect(a.state().timeline).toHaveLength(1);

    a.send({ type: "postmortem" });
    await a.until(() => expect(a.state().report.status).toBe("awaiting_approval"));
    expect(a.state().report.markdown).toContain("## Root cause");

    a.send({ type: "approve" });
    await a.until(() => expect(a.state().report.status).toBe("published"));
    a.close();

    const b = await open("flow");
    await b.until(() => expect(b.messages.find((m) => m.type === "history")?.messages).toHaveLength(2));
    b.close();
  });

  it("marks a rejected draft and keeps it rejected", async () => {
    const a = await open("reject");
    a.send({ type: "chat", text: "db is slow" });
    await a.until(() => expect(a.state()?.timeline).toHaveLength(1));
    a.send({ type: "postmortem" });
    await a.until(() => expect(a.state().report.status).toBe("awaiting_approval"));
    a.send({ type: "reject" });
    await a.until(() => expect(a.state().report.status).toBe("rejected"));
    await new Promise((r) => setTimeout(r, 1000));
    expect(a.state().report.status).toBe("rejected");
    a.close();
  });

  it("rejects invalid requests and client state writes", async () => {
    const a = await open("guard");
    a.send({ type: "postmortem" });
    await a.until(() => expect(a.messages.at(-1)?.message).toContain("timeline is empty"));
    a.send({ type: "approve" });
    await a.until(() => expect(a.messages.at(-1)?.message).toContain("no draft"));
    a.send({ type: "cf_agent_state", state: { title: "hacked" } });
    await a.until(() => expect(a.messages.at(-1)?.type).toBe("cf_agent_state_error"));
    a.close();
  });
});
