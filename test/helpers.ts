import { exports } from "cloudflare:workers";
import { expect, vi } from "vitest";
import type { IncidentState } from "../src/shared/types";

export async function open(id: string) {
  const res = await exports.default.fetch(`http://x/agents/incident-agent/${id}`, {
    headers: { Upgrade: "websocket" }
  });
  const socket = res.webSocket!;
  const messages: any[] = [];
  socket.addEventListener("message", (e) => {
    messages.push(JSON.parse(e.data as string));
  });
  socket.accept();

  const until = (check: () => void | Promise<void>) => vi.waitFor(check, { timeout: 15000, interval: 50 });
  const count = (type: string) => messages.filter((m) => m.type === type).length;
  const send = (m: object) => socket.send(JSON.stringify(m));
  const state = () => messages.filter((m) => m.type === "cf_agent_state").at(-1)?.state as IncidentState;

  return {
    messages,
    send,
    state,
    until,
    count,
    close: () => socket.close(),
    /** Sends a chat message and waits for the streamed reply to finish. */
    async say(text: string) {
      const replies = count("reply_end");
      send({ type: "chat", text });
      await until(() => expect(count("reply_end")).toBe(replies + 1));
    },
    async untilReport(status: IncidentState["report"]["status"], revision?: number) {
      await until(() => {
        expect(state().report.status).toBe(status);
        if (revision !== undefined) expect(state().report.revision).toBe(revision);
      });
    },
    async untilError(text: string) {
      await until(() => expect(messages.filter((m) => m.type === "error").at(-1)?.message).toContain(text));
    }
  };
}
