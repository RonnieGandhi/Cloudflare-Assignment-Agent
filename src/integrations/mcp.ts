import { McpServer } from "@modelcontextprotocol/server";
import { getAgentByName } from "agents";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { registry, type Match } from "../registry/incident-registry";
import type { IncidentSnapshot } from "../shared/types";

const reply = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const failure = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

function createServer(env: Env) {
  const server = new McpServer({ name: "incident-scribe", version: "1.0.0" });

  // Only incidents already in the list can be addressed, so a tool call cannot create new ones.
  const find = async (id: string) =>
    (await registry(env).listIncidents()).some((i) => i.id === id)
      ? getAgentByName(env.IncidentAgent, id)
      : null;

  server.registerTool(
    "list_incidents",
    { description: "List the most recent incidents with severity and status", inputSchema: z.object({}) },
    async () => reply(await registry(env).listIncidents())
  );

  server.registerTool(
    "get_incident",
    {
      description: "Get one incident: timeline, severity, status and any published postmortem",
      inputSchema: z.object({ id: z.string() })
    },
    async ({ id }) => {
      const agent = await find(id);
      return agent ? reply((await agent.snapshot()) as IncidentSnapshot) : failure("Unknown incident");
    }
  );

  server.registerTool(
    "search_knowledge",
    {
      description: "Search runbooks and published postmortems for a symptom",
      inputSchema: z.object({ query: z.string().min(3).max(500) })
    },
    async ({ query }) => reply((await registry(env).search(query, { limit: 5 })) as Match[])
  );

  server.registerTool(
    "add_timeline_event",
    {
      description: "Record something that happened on an open incident",
      inputSchema: z.object({
        id: z.string(),
        description: z.string().min(1).max(300),
        time: z.string().max(40).default("")
      })
    },
    async ({ id, description, time }) => {
      const agent = await find(id);
      if (!agent) return failure("Unknown incident");
      return (await agent.addEvent({ time, description }))
        ? reply({ recorded: true })
        : failure("The incident is resolved or already has this event");
    }
  );

  return server;
}

export const handleMcp = (request: Request, env: Env, ctx: ExecutionContext) =>
  createMcpHandler(() => createServer(env))(request, env, ctx);
