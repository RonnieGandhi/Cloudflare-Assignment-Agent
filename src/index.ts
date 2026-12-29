import { routeAgentRequest } from "agents";
import { isAuthorized, isSameOrigin, login } from "./auth";
import { registry } from "./registry";

export { IncidentAgent } from "./agent/incident-agent";
export { IncidentRegistry } from "./registry";
export { PostmortemWorkflow } from "./workflow/postmortem";

// Only this route reaches an agent; IDs are restricted to a safe alphabet.
const AGENT_PATH = /^\/agents\/incident-agent\/[A-Za-z0-9_-]{3,64}$/;

const notFound = () => new Response("Not found", { status: 404 });

export default {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url);
    if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
    if (pathname === "/api/login" && request.method === "POST") return login(request, env);
    if (!(await isAuthorized(request, env))) return new Response("Unauthorized", { status: 401 });

    if (pathname === "/api/incidents" && request.method === "GET") {
      return Response.json(await registry(env).listIncidents());
    }
    if (AGENT_PATH.test(pathname)) return (await routeAgentRequest(request, env)) ?? notFound();
    return notFound();
  }
} satisfies ExportedHandler<Env>;
