# Integrations

| File | Contents |
| --- | --- |
| [webhook.ts](webhook.ts) | `POST /webhooks/alerts` |
| [alerts.ts](alerts.ts) | Alert schema, signature check, mapping to timeline events |
| [mcp.ts](mcp.ts) | `/mcp` server |

## Alert webhook

Headers:

| Header | Value |
| --- | --- |
| `X-Scribe-Timestamp` | Unix time in seconds, within 5 minutes |
| `X-Scribe-Signature` | `sha256=` + hex HMAC-SHA256 of `<timestamp>.<raw body>` with `WEBHOOK_SECRET` |

Body:

```json
{
  "id": "delivery-123",
  "alertKey": "checkout-5xx",
  "status": "firing",
  "severity": "critical",
  "title": "Checkout 5xx rate above 5%",
  "description": "optional",
  "startsAt": "2026-12-29T14:02:00Z"
}
```

`severity` maps `critical`, `warning` and `info` to SEV1, SEV2 and SEV3. Alerts with the same `alertKey`
go to one incident until it is resolved.

| Response | Meaning |
| --- | --- |
| 202 `accepted` | Queued on the incident |
| 200 `duplicate` | This `id` was already handled |
| 200 `ignore` | A recovery for something with no open incident |
| 400, 401, 413 | Invalid body, signature or size |
| 404 | `WEBHOOK_SECRET` is not set |

[scripts/send-alert.mjs](../../scripts/send-alert.mjs) signs and sends one.

## MCP tools

| Tool | Effect |
| --- | --- |
| `list_incidents` | Recent incidents |
| `get_incident` | Timeline, severity, status and published postmortem |
| `search_knowledge` | Runbooks and published postmortems |
| `add_timeline_event` | Records an event on an open incident |

Tools can only address incidents that already appear in the list. Unapproved drafts are never returned.
