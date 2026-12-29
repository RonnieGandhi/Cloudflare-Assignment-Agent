# IncidentRegistry

A single shared Durable Object, addressed by the name `global`.

| File | Contents |
| --- | --- |
| [incident-registry.ts](incident-registry.ts) | Incident list, document index and similarity search |
| [runbooks.ts](runbooks.ts) | Built-in runbooks |

## Data

- `incidents`: what the sidebar lists (latest 50). An incident appears once its timeline has an entry.
- `documents`: runbooks and approved postmortems with their embeddings.

## Search

The query is embedded and compared with every document by cosine similarity. Matches below
`MIN_SIMILARITY` are dropped and the current incident is excluded. Chat takes the top 2 and the Workflow
the top 3.

## Adding a runbook

Add an entry to [runbooks.ts](runbooks.ts) with a new `runbook:` ID. Missing IDs are indexed on the next
search. Editing the text of an existing ID does not re-index it, so give changed runbooks a new ID.
