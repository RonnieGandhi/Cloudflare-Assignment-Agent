# IncidentAgent

`IncidentAgent` is one Durable Object per incident, built on the Agents SDK `Agent` class.
`DictationAgent` turns speech into text and nothing else.

| File | Contents |
| --- | --- |
| [incident-agent.ts](incident-agent.ts) | Chat turns, alerts, check-ins, review decisions, workflow callbacks |
| [memory.ts](memory.ts) | SQLite tables: `messages`, `summary`, `hits` (rate-limit window) |
| [protocol.ts](protocol.ts) | Schema for every message a browser may send |
| [dictation-agent.ts](dictation-agent.ts) | Voice input, with a 2 minute session limit |

## WebSocket protocol

Browser to agent, as JSON:

| `type` | Fields | Effect |
| --- | --- | --- |
| `chat` | `text` (up to 4000 characters) | Extract facts, recall, stream a reply |
| `postmortem` | | Start the Workflow |
| `review` | `decision`: `approve`, `revise` or `reject`; `feedback` | Answer a waiting draft |
| `remove_event` | `id` | Delete a timeline entry |
| `set_status` | `status`: `open` or `resolved` | Resolve or reopen |
| `reset` | | Delete this incident's memory and index entry |

Agent to browser:

| `type` | Meaning |
| --- | --- |
| `cf_agent_state` | Full state, sent by the SDK on connect and on every change |
| `history` | Stored messages, on connect and after reset |
| `user` | A chat message was accepted |
| `token` | A piece of the streamed reply |
| `reply_end` | The reply is finished |
| `assistant` | A whole message the agent sent unprompted (check-in) |
| `error` | The request was refused or failed |
| `cf_agent_state_error` | A browser tried to write state |

## Limits

| Setting | Value |
| --- | --- |
| Model-backed requests (`chat`, `postmortem`, `review`) | 20 per minute |
| History sent to the model | 12,000 characters |
| Summarise when unsummarised messages exceed | 24, keeping the latest 12 verbatim |
| Timeline entries | 100 |
| Check-in after silence | SEV1 15 minutes, SEV2 30 minutes, otherwise none |

## Report status

`none` → `drafting` → `awaiting_approval` → `publishing` → `published`

Requesting changes returns to `drafting`. A draft can also end as `rejected` or `failed`, and a new one
can then be generated.

Chat turns, alerts and `reset` run one at a time, so a reset cannot race a reply in progress.

## Restarts

Each reply runs inside `runFiber`. If the object restarts mid-reply, `onFiberRecovered` queues
`resumeReply`, which answers only if the message is still the latest and unanswered.

## Read-only viewers

A connection opened with `?view=` is read-only: the SDK rejects state writes, and every message is
refused before it is parsed.

## Methods called by other code

`queueAlert`, `addEvent` and `snapshot` serve the [integrations](../integrations/). `saveDraft` and
`publish` serve the Workflow. None is callable from a browser.
