import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { IncidentAgent } from "../src/agent/incident-agent";
import { open } from "./helpers";

const inAgent = <T>(id: string, fn: (agent: IncidentAgent) => T | Promise<T>) =>
  runInDurableObject(env.IncidentAgent.getByName(id) as never, fn as never) as Promise<T>;

const checkIns = (id: string) =>
  inAgent(id, async (agent) => (await agent.listSchedules()).filter((s) => s.callback === "checkIn"));

describe("conversation and memory", () => {
  it("streams a reply, builds a deduplicated timeline and survives reconnects", async () => {
    const a = await open("memory");
    await a.say("14:02 checkout returns 500");
    await a.say("14:02 checkout returns 500");
    expect(a.state().severity).toBe("SEV2");
    expect(a.state().timeline).toHaveLength(1);
    a.close();

    const b = await open("memory");
    await b.until(() => expect(b.messages.find((m) => m.type === "history")?.messages).toHaveLength(4));
    b.close();
  });

  it("lets the engineer remove a wrong timeline entry", async () => {
    const a = await open("remove");
    await a.say("09:00 cache flushed");
    a.send({ type: "remove_event", id: a.state().timeline[0].id });
    await a.until(() => expect(a.state().timeline).toHaveLength(0));
    a.close();
  });

  it("still replies when fact extraction returns garbage", async () => {
    const a = await open("degraded");
    await a.say("something odd [[fail-extraction]]");
    expect(a.messages.filter((m) => m.type === "token").length).toBeGreaterThan(0);
    expect(a.count("error")).toBe(0);
    a.close();
  });

  it("folds old turns into a rolling summary", async () => {
    const a = await open("long-running");
    for (let i = 0; i < 14; i++) await a.say(`step ${i} still investigating`);
    await a.until(async () => {
      const rows = await inAgent("long-running", (agent) => agent.sql<{ up_to: number }>`SELECT up_to FROM summary`);
      expect(rows[0]?.up_to).toBeGreaterThan(0);
    });
    a.close();
  });
});

describe("check-ins", () => {
  it("schedules one for a severe open incident and cancels it when resolved", async () => {
    const a = await open("nudge");
    await a.say("SEV1 site is down");
    await a.say("SEV1 still down");
    expect(await checkIns("nudge")).toHaveLength(1);

    await inAgent("nudge", (agent) => agent.checkIn());
    await a.until(() => expect(a.messages.find((m) => m.type === "assistant")?.content).toContain("15 minutes"));

    a.send({ type: "set_status", status: "resolved" });
    await a.until(async () => expect(await checkIns("nudge")).toHaveLength(0));
    a.close();
  });
});

describe("guards", () => {
  it("rejects invalid actions and client state writes", async () => {
    const a = await open("guard");
    a.send({ type: "postmortem" });
    await a.untilError("timeline is empty");
    a.send({ type: "review", decision: "approve" });
    await a.untilError("no draft");
    a.send({ type: "drop_tables" });
    await a.until(() => expect(a.count("error")).toBe(3));
    a.send({ type: "chat", text: "x".repeat(4001) });
    await a.untilError("under 4000");
    a.send({ type: "cf_agent_state", state: { title: "hacked" } });
    await a.until(() => expect(a.count("cf_agent_state_error")).toBe(1));
    a.close();
  });

  it("rate limits requests that cost inference", async () => {
    const a = await open("flood");
    for (let i = 0; i < 21; i++) a.send({ type: "review", decision: "approve" });
    await a.untilError("Too many requests");
    a.close();
  });

  it("clears memory on reset", async () => {
    const a = await open("wipe");
    await a.say("10:00 queue backed up");
    a.send({ type: "reset" });
    await a.until(() => expect(a.state().timeline).toHaveLength(0));
    await a.until(() => expect(a.messages.filter((m) => m.type === "history").at(-1)?.messages).toEqual([]));
    a.close();
  });
});
