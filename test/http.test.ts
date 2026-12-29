import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../mocks/worker";

const call = (path: string, init: RequestInit = {}, key?: string) =>
  worker.fetch(new Request(`http://x${path}`, init), { ...env, ACCESS_KEY: key } as Env, createExecutionContext());

describe("HTTP surface", () => {
  it("is open when no access key is configured", async () => {
    expect((await call("/api/incidents")).status).toBe(200);
  });

  it("requires the login cookie when a key is set", async () => {
    expect((await call("/api/incidents", {}, "s3cret")).status).toBe(401);
    expect((await call("/agents/incident-agent/abc", {}, "s3cret")).status).toBe(401);

    const wrong = await call("/api/login", { method: "POST", body: '{"key":"nope"}' }, "s3cret");
    expect(wrong.status).toBe(401);

    const login = await call("/api/login", { method: "POST", body: '{"key":"s3cret"}' }, "s3cret");
    expect(login.status).toBe(204);
    const cookie = login.headers.get("Set-Cookie")!.split(";")[0];
    expect(cookie).not.toContain("s3cret");
    expect((await call("/api/incidents", { headers: { Cookie: cookie } }, "s3cret")).status).toBe(200);
  });

  it("blocks cross-origin requests and unknown routes", async () => {
    expect((await call("/api/incidents", { headers: { Origin: "http://evil.example" } })).status).toBe(403);
    expect((await call("/agents/incident-registry/global")).status).toBe(404);
    expect((await call("/agents/incident-agent/a")).status).toBe(404);
    expect((await call("/agents/postmortem-workflow/abc")).status).toBe(404);
  });
});
