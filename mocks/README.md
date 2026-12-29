# Mock mode

Runs the real app with a scripted stand-in for Workers AI, so no Cloudflare account is needed. The
automated tests use it too.

```bash
npm run dev:mock        # http://localhost:8787
```

| File | Contents |
| --- | --- |
| [ai.ts](ai.ts) | Deterministic replies, JSON responses and embeddings |
| [worker.ts](worker.ts) | Subclasses the agents, registry and Workflow to inject the stand-ins |
| [wrangler.jsonc](wrangler.jsonc) | Same bindings without `AI`, a lower `MIN_SIMILARITY` and a local-only `WEBHOOK_SECRET` |

## What the stand-in does

- Replies with a fixed sentence.
- Turns each message into one timeline event. Messages ending in `?` produce none.
- Takes the severity from `SEV1`, `SEV2` or `SEV3` in the text, otherwise `SEV2`.
- Builds embeddings from word counts, so texts sharing words match.
- "Hears" `checkout errors are rising` for any dictation.

Include `[[fail-extraction]]` in a message to force invalid extraction output, `[[unsupported]]` to make
the fact check flag a claim, or `[[slow]]` to delay the reply by 8 seconds, long enough to restart the
server and watch it recover.

To try share links, put `ACCESS_KEY=anything` in `mocks/.dev.vars`.

It says nothing about how Llama 3.3 or Nova 3 will behave. Use `npm run dev` and `npm run smoke` for that.

`worker.ts` redeclares `run()` on the Workflow subclass on purpose: the Agents SDK only sets up
`this.agent` for a `run()` declared on the class being instantiated.
