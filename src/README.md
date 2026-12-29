# Worker source

| File or folder | Cloudflare primitive | Responsibility |
| --- | --- | --- |
| [index.ts](index.ts) | Worker | Entry point: auth checks, `/api/*`, `/mcp`, `/webhooks/alerts`, agent routing |
| [auth.ts](auth.ts) | | Access-key cookie and bearer token, share tokens, same-origin check |
| [env.d.ts](env.d.ts) | | Types for optional secrets |
| [agent/](agent/) | Durable Object (Agents SDK) | Live state and memory for one incident, and dictation |
| [integrations/](integrations/) | Webhooks, MCP | Entry points for other systems |
| [workflow/](workflow/) | Workflows | Durable postmortem pipeline with human review |
| [registry/](registry/) | Durable Object | Shared incident list and knowledge base |
| [ai/](ai/) | Workers AI | Model calls, prompts and output schemas |
| [shared/](shared/) | | Types and timeline helpers used across the above |

## Where a request goes

1. [index.ts](index.ts) checks the caller: a signature for alerts, a bearer token for MCP, and a cookie or share token for browsers. Static files are served before the Worker runs.
2. `/agents/incident-agent/<id>` upgrades to a WebSocket on the agent for that ID. IDs are 3 to 64 characters of letters, digits, `_` or `-`.
3. The agent handles chat itself and hands postmortems to the Workflow.
4. The Workflow calls back into the agent with progress and drafts.

## Changing things

- **Prompts:** [ai/prompts.ts](ai/prompts.ts). Wrap anything a user or document supplied in `data()`.
- **Structured output:** [ai/schemas.ts](ai/schemas.ts). One zod schema produces both the JSON-mode request and the validation.
- **Bindings:** edit [wrangler.jsonc](../wrangler.jsonc) and [mocks/wrangler.jsonc](../mocks/wrangler.jsonc) together.
- **Binding types:** `npm run typecheck` regenerates them.
