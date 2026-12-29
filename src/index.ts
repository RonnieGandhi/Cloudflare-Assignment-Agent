import { routeAgentRequest } from "agents";
import { createViewToken, hasBearer, isAuthorized, isSameOrigin, login, verifyViewToken } from "./auth";
import { handleMcp } from "./integrations/mcp";
import { handleAlertWebhook } from "./integrations/webhook";
import { registry } from "./registry/incident-registry";

export { DictationAgent } from "./agent/dictation-agent";
export { IncidentAgent } from "./agent/incident-agent";
export { IncidentRegistry } from "./registry/incident-registry";
export { PostmortemWorkflow } from "./workflow/postmortem";

// Only these routes reach an agent; IDs are restricted to a safe alphabet.
const AGENT_PATH = /^\/agents\/(incident-agent|dictation-agent)\/([A-Za-z0-9_-]{3,64})$/;
const SHARE_PATH = /^\/api\/incidents\/([A-Za-z0-9_-]{3,64})\/share$/;

const notFound = () => new Response("Not found", { status: 404 });
const unauthorized = () => new Response("Unauthorized", { status: 401 });

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    const { pathname } = url;

    // Machine callers authenticate with a signature or bearer token, not the browser cookie.
    if (pathname === "/webhooks/alerts" && request.method === "POST") return handleAlertWebhook(request, env);
    if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
    if (pathname === "/mcp") return (await hasBearer(request, env)) ? handleMcp(request, env, ctx) : unauthorized();

    if (pathname === "/api/login" && request.method === "POST") return login(request, env);

    const agent = pathname.match(AGENT_PATH);
    if (!(await isAuthorized(request, env))) {
      // A share link opens exactly one incident, and the agent treats it as read-only.
      const view = url.searchParams.get("view");
      const shared =
        agent?.[1] === "incident-agent" && view && (await verifyViewToken(env.ACCESS_KEY!, agent[2], view));
      if (!shared) return unauthorized();
    }

    if (agent) return (await routeAgentRequest(request, env)) ?? notFound();
    if (pathname === "/api/incidents" && request.method === "GET") {
      return Response.json(await registry(env).listIncidents());
    }
    const share = pathname.match(SHARE_PATH);
    if (share && request.method === "POST") {
      if (!env.ACCESS_KEY) return new Response("Set ACCESS_KEY to create read-only links", { status: 409 });
      const { token, expires } = await createViewToken(env.ACCESS_KEY, share[1]);
      return Response.json({ path: `/?view=${token}#${share[1]}`, expires });
    }
    return notFound();
  }
} satisfies ExportedHandler<Env>;
