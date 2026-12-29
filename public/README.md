# Browser UI

Plain HTML, CSS and JavaScript served as Workers static assets. There is no build step.

| File | Contents |
| --- | --- |
| [index.html](index.html) | Incident list, chat, and the timeline and postmortem panel |
| [app.js](app.js) | WebSocket client, rendering, dictation button, sharing, sign-in |
| [style.css](style.css) | Layout, light and dark, narrow screens |

- The incident ID is in the URL hash, so reloading or sharing a link resumes the incident.
- All model and user text is rendered with `textContent`, never as HTML.
- State arrives from the agent and is only displayed; changes are sent as [protocol messages](../src/agent/README.md).
- Dictation fills the message box. Nothing is sent until you press Send.
- `voice.js` is built from [client/voice.js](../client/voice.js) by Wrangler and loaded on first use. It is not committed.
- A share link (`?view=`) hides every control; the server enforces read-only regardless.
- This README is excluded from the served files by [.assetsignore](.assetsignore).
