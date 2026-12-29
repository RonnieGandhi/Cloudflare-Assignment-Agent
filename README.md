# cf_ai_incident_scribe

An AI copilot for production incidents, built on Cloudflare. Tell it what is happening, by typing or
speaking. It keeps a structured timeline, recalls similar past incidents and runbooks, nudges you when
a severe incident goes quiet, and drafts a blameless postmortem that you review before it is published.

![Incident Scribe running in mock mode](docs/screenshot.png)

*Screenshot taken in mock mode, where a scripted stand-in replaces the model.*

## Assignment checklist

| Requirement | Implementation |
| --- | --- |
| LLM | Llama 3.3 70B on Workers AI for chat (streamed), fact extraction (JSON mode), drafting, fact checking and revision. `bge-base-en-v1.5` for embeddings. |
| Workflow / coordination | A Cloudflare Workflow drafts postmortems with parallel steps, retries and a human review loop. Durable Objects coordinate each incident. |
| User input | Chat over WebSocket, plus voice dictation through the browser's Web Speech API. Served with Workers static assets. |
| Memory / state | Four layers in Durable Object SQLite: recent turns, rolling summary, structured timeline, and a searchable cross-incident knowledge base. |

## Run it

Requires Node 22 or newer.

```bash
npm install
```

**Without a Cloudflare account** (scripted model, everything else real):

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
npx wrangler secret put ACCESS_KEY     # recommended: see Security
```

### Try this

1. `14:02 SEV2: checkout API returning 500s right after the 14:00 deploy`
2. `14:20 rolled back, error rate is back to normal`
3. Click **Generate postmortem**, then **Request changes** with `add that no alert fired; a customer reported it`.
4. **Approve and publish**.
5. Click **New incident** and describe a similar failure. The first postmortem appears under *Related knowledge*.

## Test

```bash
npm run typecheck
npm test                # runs inside the Workers runtime; no account needed
npm run smoke           # end to end against a running app
BASE_URL=https://<your-worker> ACCESS_KEY=... npm run smoke
```

The tests replace Workers AI with a deterministic stand-in ([test/mock-ai.ts](test/mock-ai.ts)), so they
cover the coordination logic and failure paths, not model quality. Run `npm run smoke` against a real
deployment to check the model end to end.

## Design

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for diagrams and data flow.

| Path | Contents |
| --- | --- |
| [src/index.ts](src/index.ts) | Routing and request checks |
| [src/agent/](src/agent/) | One agent per incident: protocol, memory, check-ins |
| [src/workflow/](src/workflow/) | Postmortem Workflow |
| [src/registry.ts](src/registry.ts) | Incident list and semantic search |
| [src/ai/](src/ai/) | Model calls, prompts and output schemas |
| [public/](public/) | UI, no build step |

### Decisions worth knowing

- **The model never writes the timeline into the postmortem.** It is rendered from stored data, and you can delete events the extractor got wrong.
- **Model output is validated.** JSON responses are parsed against a schema. Extraction, recall, summarising and the fact check degrade gracefully when they fail.
- **A human publishes.** Only approved postmortems enter the knowledge base, so unreviewed model text is never recalled later.
- **Search is brute-force cosine similarity in SQLite.** No extra resources to provision and fine at this scale. Vectorize is the next step for a large corpus.
- **Retrieval runs on every turn instead of model tool calling.** Behaviour is predictable and testable.

## Security

- `ACCESS_KEY` gates the API and WebSocket with an HttpOnly, SameSite=Strict cookie. **Without it, anyone with the URL can read incidents and spend your inference quota.**
- Cross-origin requests are rejected, including WebSocket upgrades.
- Browsers cannot write agent state, and every client message is schema-validated.
- Each incident is limited to 20 model-backed requests per minute.
- Engineer notes and retrieved documents are delimited as untrusted data in prompts. This reduces prompt injection risk but does not remove it.

## Limitations

- One shared access key: no user accounts or per-incident permissions. The rate limit is per incident, not per user.
- The similarity threshold (`MIN_SIMILARITY` in [wrangler.jsonc](wrangler.jsonc)) is a starting value that should be tuned on real data.
- Voice input depends on browser support, and the button is hidden where unavailable.
- A draft left unreviewed for 24 hours expires and has to be generated again.

## AI assistance

Built with AI assistance. The prompt history is in [PROMPTS.md](PROMPTS.md).
