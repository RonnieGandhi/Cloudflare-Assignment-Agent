import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { env } from "cloudflare:workers";
import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../mocks/worker";
import type { IncidentAgent } from "../src/agent/incident-agent";
import { hmacHex } from "../src/integrations/alerts";
import { open } from "./helpers";

const call = (request: Request, overrides: Partial<Env> = {}) =>
  worker.fetch(request, { ...env, ...overrides } as Env, createExecutionContext());

const inAgent = <T>(id: string, fn: (agent: IncidentAgent) => T | Promise<T>) =>
  runInDurableObject(env.IncidentAgent.getByName(id) as never, fn as never) as Promise<T>;

type AlertInput = { id?: string; key: string; status?: "firing" | "resolved"; severity?: string };

async function sendAlert(
  { id = crypto.randomUUID(), key, status = "firing", severity = "warning" }: AlertInput,
  { secret = "local-mock-secret", age = 0, overrides = {} as Partial<Env> } = {}
) {
  const body = JSON.stringify({
    id,
    alertKey: key,
    status,
    severity,
    title: `${key} is unhealthy`,
    description: "HTTP 500 errors after deploy"
  });
  const timestamp = Math.floor(Date.now() / 1000) - age;
  const response = await call(
    new Request("http://x/webhooks/alerts", {
      method: "POST",
      body,
      headers: {
        "X-Scribe-Timestamp": String(timestamp),
        "X-Scribe-Signature": `sha256=${await hmacHex(secret, `${timestamp}.${body}`)}`
      }
    }),
    overrides
  );
  const json = response.headers.get("Content-Type")?.includes("json")
    ? ((await response.json()) as { status: string; incidentId?: string })
    : undefined;
  return { code: response.status, ...json };
}

describe("alert webhooks", () => {
  it("opens an incident, groups repeats and ignores redelivery", async () => {
    const first = await sendAlert({ id: "d-1", key: "checkout" });
    expect(first.code).toBe(202);
    const a = await open(first.incidentId!);
    await a.until(() => expect(a.state()?.timeline).toHaveLength(1));
    expect(a.state().severity).toBe("SEV2");
    await a.until(() => expect(a.state().sources.length).toBeGreaterThan(0));

    expect((await sendAlert({ id: "d-1", key: "checkout" })).status).toBe("duplicate");
    expect((await sendAlert({ key: "checkout" })).incidentId).toBe(first.incidentId);
    const worse = await sendAlert({ key: "checkout", severity: "critical" });
    expect(worse.incidentId).toBe(first.incidentId);
    await a.until(() => expect(a.state().severity).toBe("SEV1"));
    expect(a.state().timeline).toHaveLength(2);
    await a.say("errors are still rising");
    expect(a.state().severity).toBe("SEV1");
    await a.say("impact is small now, SEV3");
    expect(a.state().severity).toBe("SEV3");
    a.close();
  });

  it("reports recovery without closing the incident, and opens a new one after resolve", async () => {
    const first = await sendAlert({ key: "search" });
    const a = await open(first.incidentId!);
    await a.until(() => expect(a.state()?.timeline).toHaveLength(1));

    await sendAlert({ key: "search", status: "resolved", severity: "info" });
    await a.until(() => expect(a.state().timeline).toHaveLength(2));
    expect(a.state().status).toBe("open");
    expect(a.state().severity).toBe("SEV2");

    a.send({ type: "set_status", status: "resolved" });
    await a.until(async () => {
      const listed = await env.REGISTRY.getByName("global").listIncidents();
      expect(listed.find((i) => i.id === first.incidentId)?.status).toBe("resolved");
    });
    expect((await sendAlert({ key: "search", status: "resolved" })).status).toBe("ignore");
    expect((await sendAlert({ key: "search" })).incidentId).not.toBe(first.incidentId);
    a.close();
  });

  it("rejects bad signatures, replays and a missing secret", async () => {
    expect((await sendAlert({ key: "x" }, { secret: "wrong" })).code).toBe(401);
    expect((await sendAlert({ key: "x" }, { age: 600 })).code).toBe(401);
    expect((await sendAlert({ key: "x" }, { overrides: { WEBHOOK_SECRET: "" } })).code).toBe(404);
  });
});

describe("MCP server", () => {
  async function connect(key?: string) {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://x/mcp"), {
        fetch: (input, init) => {
          const request = new Request(input, init);
          if (key) request.headers.set("Authorization", `Bearer ${key}`);
          return call(request, key ? { ACCESS_KEY: key } : {});
        }
      })
    );
    return client;
  }

  const textOf = (result: { content: unknown }) => (result.content as { text: string }[])[0].text;

  it("lists, reads, searches and annotates incidents", async () => {
    const a = await open("mcp-incident");
    await a.say("08:00 SEV2 login is failing");
    a.close();

    const client = await connect("s3cret");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_timeline_event",
      "get_incident",
      "list_incidents",
      "search_knowledge"
    ]);
    const added = await client.callTool({
      name: "add_timeline_event",
      arguments: { id: "mcp-incident", description: "Restarted the auth service", time: "08:05" }
    });
    expect(added.isError).toBeFalsy();
    const incident = JSON.parse(textOf(await client.callTool({ name: "get_incident", arguments: { id: "mcp-incident" } })));
    expect(incident.timeline).toHaveLength(2);
    expect(incident.postmortem).toBeNull();
    const found = await client.callTool({ name: "search_knowledge", arguments: { query: "database connection timeouts" } });
    expect(textOf(found)).toContain("Runbook");
    const unknown = await client.callTool({ name: "get_incident", arguments: { id: "nope-nope" } });
    expect(unknown.isError).toBe(true);
  });

  it("requires the bearer token when a key is set", async () => {
    const request = new Request("http://x/mcp", { method: "POST", body: "{}" });
    expect((await call(request, { ACCESS_KEY: "s3cret" })).status).toBe(401);
  });
});

describe("read-only share links", () => {
  const key = { ACCESS_KEY: "s3cret" };

  async function connectShared(path: string) {
    const response = await call(new Request(`http://x${path}`, { headers: { Upgrade: "websocket" } }), key);
    const socket = response.webSocket;
    const messages: any[] = [];
    socket?.addEventListener("message", (e) => {
      messages.push(JSON.parse(e.data as string));
    });
    socket?.accept();
    return { status: response.status, socket: socket!, messages };
  }

  it("lets a viewer watch one incident and change nothing", async () => {
    const a = await open("shared-incident");
    await a.say("07:00 queue is growing");

    const login = await call(new Request("http://x/api/login", { method: "POST", body: '{"key":"s3cret"}' }), key);
    const Cookie = login.headers.get("Set-Cookie")!.split(";")[0];
    const share = await call(
      new Request("http://x/api/incidents/shared-incident/share", { method: "POST", headers: { Cookie } }),
      key
    );
    const { path } = (await share.json()) as { path: string };
    const token = new URLSearchParams(path.slice(1).split("#")[0]).get("view")!;

    const viewer = await connectShared(`/agents/incident-agent/shared-incident?view=${token}`);
    expect(viewer.status).toBe(101);
    await a.until(() => expect(viewer.messages.some((m) => m.type === "cf_agent_state")).toBe(true));
    viewer.socket.send(JSON.stringify({ type: "reset" }));
    await a.until(() => expect(viewer.messages.at(-1)?.message).toContain("read-only"));
    viewer.socket.send(JSON.stringify({ type: "cf_agent_state", state: { title: "x" } }));
    await a.until(() => expect(viewer.messages.at(-1)?.type).toBe("cf_agent_state_error"));
    expect(a.state().timeline).toHaveLength(1);

    expect((await connectShared(`/agents/incident-agent/other-incident?view=${token}`)).status).toBe(401);
    expect((await connectShared(`/agents/dictation-agent/shared-incident?view=${token}`)).status).toBe(401);
    expect((await call(new Request(`http://x/api/incidents?view=${token}`), key)).status).toBe(401);
    viewer.socket.close();
    a.close();
  });
});

describe("interrupted replies", () => {
  it("answers a message that was left without a reply", async () => {
    const a = await open("interrupted");
    await inAgent("interrupted", async (agent) => {
      const [row] = agent.sql<{ id: number }>`
        INSERT INTO messages (role, content) VALUES ('user', '06:00 workers are crashing') RETURNING id`;
      await agent.onFiberRecovered({
        id: "f",
        name: "reply",
        snapshot: { messageId: row.id },
        createdAt: Date.now(),
        recoveryReason: "interrupted"
      });
    });
    await a.until(() => expect(a.count("reply_end")).toBe(1));
    expect(a.state().timeline).toHaveLength(1);
    a.close();
  });
});

describe("dictation", () => {
  it("returns a transcript for streamed audio", async () => {
    const response = await call(
      new Request("http://x/agents/dictation-agent/voice-incident", { headers: { Upgrade: "websocket" } })
    );
    const socket = response.webSocket!;
    const messages: any[] = [];
    socket.addEventListener("message", (e) => {
      messages.push(JSON.parse(e.data as string));
    });
    socket.accept();
    const a = await open("voice-helper");
    socket.send(JSON.stringify({ type: "start_call" }));
    await a.until(() => expect(messages.some((m) => m.status === "listening")).toBe(true));
    for (let i = 0; i < 4; i++) socket.send(new ArrayBuffer(4096));
    await a.until(() =>
      expect(messages.find((m) => m.type === "transcript")?.text).toBe("checkout errors are rising")
    );
    socket.send(JSON.stringify({ type: "end_call" }));
    socket.close();
    a.close();
  });
});
