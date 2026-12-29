# Architecture

```mermaid
flowchart LR
  B[Browser<br/>chat + voice] <-->|WebSocket| W[Worker<br/>origin + auth checks]
  W <--> A[IncidentAgent<br/>Durable Object, one per incident]
  A <-->|search, upsert| R[IncidentRegistry<br/>Durable Object, shared]
  A -->|start, review events| F[PostmortemWorkflow]
  F -->|progress, drafts| A
  F -->|context, publish to index| R
  A --> AI[Workers AI]
  F --> AI
  R --> AI
```

## One chat turn

1. The message is validated, rate limited and queued, so turns never interleave.
2. Llama 3.3 extracts new facts in JSON mode. They are validated, deduplicated and merged into the timeline.
3. The message is embedded and matched against runbooks and published postmortems.
4. The reply is streamed, using the timeline, rolling summary, related documents and recent turns within a character budget.
5. If more than 24 turns are unsummarised, older ones are folded into the summary.
6. A check-in alarm is pushed back (SEV1: 15 minutes, SEV2: 30 minutes).

## Memory

| Layer | Stored in | Purpose |
| --- | --- | --- |
| Recent turns | Agent SQLite | Immediate conversational context |
| Rolling summary | Agent SQLite | Long incidents beyond the context window |
| Timeline, severity, report | Agent state, synced to browsers | Structured facts you can see and correct |
| Postmortems and runbooks with embeddings | Registry SQLite | Recall across incidents |

## Postmortem workflow

```mermaid
flowchart TD
  G[gather context] --> S[draft summary]
  G --> C[draft root cause]
  C --> I[draft action items]
  S --> K[fact check]
  I --> K
  K -->|unsupported claims| X[fix draft] --> V
  K -->|clean| V[save draft]
  V --> H{wait for review<br/>up to 24h}
  H -->|request changes, max 3| Z[revise] --> V
  H -->|discard| E[end]
  H -->|approve| P[publish] --> N[index for recall]
```

- Each model call is its own step with exponential-backoff retries, so finished work is not repeated after a failure or restart.
- The workflow sleeps at the review step at no compute cost.
- Each run has an ID stored on the agent before it starts. Callbacks from a superseded or cleared run are ignored.
- A decision is accepted only while the agent is awaiting one, so a double click cannot deliver two.
