# Tests

Vitest runs them inside the Workers runtime, so Durable Objects, SQLite, alarms, WebSockets and Workflows
are real. Workers AI and the speech transcriber are replaced, by [mocks/](../mocks/).

```bash
npm test
```

| File | Covers |
| --- | --- |
| [unit.test.ts](unit.test.ts) | Stream parsing, timeline merging, history budget, similarity, rendering, safety helpers |
| [agent.test.ts](agent.test.ts) | Chat, memory and summarising, check-ins, input validation, rate limit, reset |
| [postmortem.test.ts](postmortem.test.ts) | Publish and recall, revision, fact-check warnings, discard |
| [http.test.ts](http.test.ts) | Sign-in, cross-origin blocking, routing |
| [integrations.test.ts](integrations.test.ts) | Alerts, MCP with a real client, share links, reply recovery, dictation |
| [helpers.ts](helpers.ts) | WebSocket test client |

For an end-to-end check against a running app, including the real model, use
[scripts/smoke.mjs](../scripts/smoke.mjs) through `npm run smoke`. It creates a temporary incident and
clears it afterwards.
