# Postmortem Workflow

[postmortem.ts](postmortem.ts) runs the pipeline and [render.ts](render.ts) assembles the markdown.
The diagram is in [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md#postmortem-workflow).

| Step | What it does |
| --- | --- |
| `gather-context` | Finds up to 3 related documents |
| `draft-summary`, `draft-root-cause` | Run in parallel |
| `draft-action-items` | Uses the root cause |
| `grounding-check` | Lists claims the incident facts do not support |
| `grounding-fix` | Runs only if something was listed |
| `save-draft-N` | Sends draft N to the agent |
| `review-N` | Waits up to 24 hours for a `review` event |
| `revise-N` | Applies the requested changes, up to 3 rounds |
| `publish`, `index-postmortem` | Marks it published and makes it searchable |

Model steps retry 3 times with exponential backoff and a 2 minute timeout.

## When things fail

| Failure | Result |
| --- | --- |
| Fact check cannot run | Draft is shown with a warning |
| Revision returns invalid JSON | Previous draft is kept, with a warning |
| Drafting fails after retries, or review times out | Report status becomes `failed` |
| Incident cleared or draft superseded | Callbacks are ignored because the run ID no longer matches |

## Rules for editing

- Keep side effects and model calls inside `step.do`, so a replay does not repeat them.
- Step names must be deterministic. Loop steps include the revision number.
