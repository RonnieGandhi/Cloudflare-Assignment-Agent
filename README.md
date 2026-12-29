# Incident Scribe

**Keep the facts. Find the cause. Close the incident.**

Incident details get lost in chat, alerts, and people's heads. Incident Scribe keeps them in one place
while your team fixes the issue.

- **Situation:** Updates are spread out, key facts get lost, and postmortems are hard to write.
- **Task:** Keep one clear incident record and help the team learn from it.
- **Action:** Take chat, voice, or alert input; build a timeline; find past incidents and runbooks;
  remind teams when severe incidents go quiet; and draft a blameless postmortem for review.
- **Result:** Teams get a shared live view, a clear record, and a reviewed report they can search later.
  Stakeholders get read-only links, and other tools can query incidents through MCP.

Built on Cloudflare with AI, live state, durable workflows, and human approval before publishing.

![Incident Scribe running in mock mode](docs/screenshot.png)

*Screenshot taken in mock mode, where a scripted stand-in replaces the model.*

## Assignment checklist

| Requirement | Implementation | Code |
| --- | --- | --- |
| LLM | Llama 3.3 70B on Workers AI: streamed chat, fact extraction (JSON mode), drafting, fact checking, revision. `bge-base-en-v1.5` for embeddings. | [src/ai/](src/ai/) |
| Workflow / coordination | A Cloudflare Workflow with parallel steps, retries and a human review loop. A Durable Object coordinates each incident. | [src/workflow/](src/workflow/), [src/agent/](src/agent/) |
| User input | Chat over WebSocket and voice dictation on Workers AI (Deepgram Nova 3) through the Agents SDK voice pipeline. Served with Workers static assets. | [public/](public/), [dictation-agent.ts](src/agent/dictation-agent.ts) |
| Memory / state | Recent messages, a rolling summary, a structured timeline and a searchable cross-incident knowledge base, all in Durable Object SQLite. | [src/agent/](src/agent/), [src/registry/](src/registry/) |

## Cloudflare features used

| Feature | Used for |
| --- | --- |
| [Agent state and SQLite](https://developers.cloudflare.com/agents/agent-class/state/) | Live incident state synced to browsers, conversation memory |
| [WebSockets and routing](https://developers.cloudflare.com/agents/agent-class/routing/) | One agent per incident, streamed replies |
| [Workflows](https://developers.cloudflare.com/agents/agent-class/run-workflows/) | Postmortem pipeline that waits for human review |
| [Scheduled tasks](https://developers.cloudflare.com/agents/agent-class/schedule-tasks/) | Check-ins on quiet incidents, dictation time limit |
| [Queue](https://developers.cloudflare.com/agents/agent-class/queue-tasks/) and [retries](https://developers.cloudflare.com/agents/agent-class/retries/) | Alert processing, resuming replies |
| [Durable execution](https://developers.cloudflare.com/agents/agent-class/durable-execution/) | A reply interrupted by a restart or deploy is finished |
| [Webhooks](https://developers.cloudflare.com/agents/agent-class/communication-channels/webhooks/) | Signed alerts open and update incidents |
| [MCP server](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/) | Four tools for querying and annotating incidents |
| [Read-only connections](https://developers.cloudflare.com/agents/agent-class/readonly-connections/) | Share links for stakeholders |
| [Voice](https://developers.cloudflare.com/agents/agent-class/communication-channels/voice/) | Speech to text |

Not used, because the problem does not call for them: sub-agents, browser and sandbox tools, email and
payments. Retrieval and actions are explicit code paths instead of an agent harness with model tool
calling.

## Run it

Requires Node 22 or newer. Run these from the repository root.

```bash
npm install
```

**Without a Cloudflare account** (scripted model, everything else real, see [mocks/](mocks/)):

```bash
npm run dev:mock        # http://localhost:8787
```

**With Llama 3.3.** Workers AI runs on Cloudflare even during local development, so sign in first.
Usage counts against your account's Workers AI allowance.

```bash
npx wrangler login
npm run dev
```

**Deploy**

```bash
npm run deploy
npx wrangler secret put ACCESS_KEY        # recommended: see Security
npx wrangler secret put WEBHOOK_SECRET    # only if you want alert webhooks
```

For local development with `npm run dev`, put the same names in a `.dev.vars` file, which git ignores.

### Try this

1. `14:02 SEV2: checkout API returning 500s right after the 14:00 deploy`, typed or dictated with **Speak**.
2. `14:20 rolled back, error rate is back to normal`
3. Click **Generate postmortem**, then **Request changes** with `add that no alert fired; a customer reported it`.
4. **Approve and publish**.
5. Click **New incident** and describe a similar failure. The first postmortem should appear under *Related knowledge*.
6. With `npm run dev:mock` running, run `npm run send-alert -- firing`, then `npm run send-alert -- resolved`. A new incident appears in the list.

**Share a read-only view** (needs `ACCESS_KEY`): open an incident and click **Share read-only link**.

**Connect an MCP client** that accepts a URL and headers:

```json
{
  "mcpServers": {
    "incident-scribe": {
      "url": "https://<your-worker>/mcp",
      "headers": { "Authorization": "Bearer <ACCESS_KEY>" }
    }
  }
}
```

## Test

```bash
npm run typecheck
npm test                # runs inside the Workers runtime; no account needed
npm run smoke           # end to end against a running app
BASE_URL=https://<your-worker> ACCESS_KEY=... npm run smoke
```

The automated tests use a scripted stand-in for Workers AI, so they cover coordination logic and failure
paths, not model quality. Run `npm run smoke` against a real deployment to check the model end to end.
Details are in [test/](test/).

## Repository layout

| Path | Contents |
| --- | --- |
| [src/](src/) | Worker source. Start here to read the code. |
| [src/agent/](src/agent/) | One agent per incident: WebSocket protocol, memory, check-ins |
| [src/workflow/](src/workflow/) | Postmortem Workflow |
| [src/registry/](src/registry/) | Incident list, semantic search, runbooks |
| [src/ai/](src/ai/) | Model calls, prompts and output schemas |
| [src/integrations/](src/integrations/) | Alert webhook and MCP server |
| [client/](client/voice.js) | Voice client, bundled into `public/voice.js` |
| [public/](public/) | Browser UI, no build step |
| [test/](test/) | Unit and integration tests |
| [mocks/](mocks/) | Scripted model used by the tests and `dev:mock` |
| [scripts/](scripts/) | Smoke test and test-alert sender |
| [docs/](docs/ARCHITECTURE.md) | Architecture diagrams and data flow |

## Design decisions

- **The model never writes the timeline into the postmortem.** It is rendered from stored data, and you can delete events the extractor got wrong.
- **Model output is validated.** JSON responses are parsed against a schema. Extraction, recall, summarising and the fact check degrade gracefully when they fail.
- **Severity moves up easily and down only on request.** Alerts never lower it, and a chat message must name the lower level.
- **A recovered alert does not close the incident.** A person confirms the impact is over.
- **Dictation fills the message box and does not send.** Misheard words are corrected before they reach the timeline.
- **A human publishes.** Only approved postmortems enter the knowledge base, so unreviewed model text is never recalled later.
- **Search is brute-force cosine similarity in SQLite.** No extra resources to provision and fine at this scale. Vectorize is the next step for a large corpus.
- **Retrieval runs on every turn instead of model tool calling.** Behaviour is predictable and testable.

## Security

- `ACCESS_KEY` gates the API and WebSocket with an HttpOnly, SameSite=Strict cookie. **Without it, anyone with the URL can read incidents and spend your inference quota.**
- Cross-origin requests are rejected, including WebSocket upgrades.
- Browsers cannot write agent state, and every client message is schema-validated.
- Each incident is limited to 20 model-backed requests per minute. Dictation sessions end after 2 minutes.
- Alert webhooks are off until `WEBHOOK_SECRET` is set. Requests need an HMAC signature over a timestamp and body, are rejected after 5 minutes, and are processed once per delivery ID.
- The MCP endpoint takes `ACCESS_KEY` as a bearer token.
- Share links are signed, expire after 24 hours and open one incident without write access. Viewers see its chat and unapproved drafts. Changing `ACCESS_KEY` revokes every link.
- Engineer notes and retrieved documents are delimited as untrusted data in prompts. This reduces prompt injection risk but does not remove it.

## Limitations

- One shared access key: no user accounts or per-incident permissions. The rate limit is per incident, not per user.
- The similarity threshold (`MIN_SIMILARITY` in [wrangler.jsonc](wrangler.jsonc)) is a starting value that should be tuned on real data.
- Alerts use one generic JSON format. PagerDuty, Grafana and others would each need a small adapter.
- Dictation needs microphone permission and HTTPS or localhost.
- A draft left unreviewed for 24 hours expires and has to be generated again.
