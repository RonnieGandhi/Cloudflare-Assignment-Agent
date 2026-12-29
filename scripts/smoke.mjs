// End-to-end check against a running app, local or deployed:
//   BASE_URL=https://... ACCESS_KEY=... npm run smoke
const base = new URL(process.env.BASE_URL ?? "http://localhost:8787");
const headers = {};

if (process.env.ACCESS_KEY) {
  const response = await fetch(new URL("/api/login", base), {
    method: "POST",
    body: JSON.stringify({ key: process.env.ACCESS_KEY })
  });
  if (!response.ok) throw new Error("Login failed");
  headers.Cookie = response.headers.get("set-cookie").split(";")[0];
}

const url = new URL(`/agents/incident-agent/smoke-${crypto.randomUUID()}`, base);
url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
const socket = new WebSocket(url, { headers });

let state;
let reply = "";
let replies = 0;
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.type === "cf_agent_state") state = message.state;
  if (message.type === "token") reply += message.text;
  if (message.type === "reply_end") replies++;
  if (message.type === "error") fail(`Server error: ${message.message}`);
};
socket.onerror = () => fail("WebSocket failed");

function fail(reason) {
  console.error(reason);
  process.exit(1);
}

async function until(label, check, timeout = 120_000) {
  const end = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > end) fail(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  console.log(`ok  ${label}`);
}

const send = (message) => socket.send(JSON.stringify(message));

await until("connection", () => socket.readyState === WebSocket.OPEN && state);
send({ type: "chat", text: "14:02 SEV2: checkout API returning 500s right after the 14:00 deploy" });
await until("streamed reply", () => replies === 1 && reply);
await until("timeline extracted", () => state.timeline.length > 0);
send({ type: "postmortem" });
await until("draft ready for review", () => state.report.status === "awaiting_approval", 300_000);
send({ type: "review", decision: "revise", feedback: "State that a rollback at 14:20 restored service." });
await until("revised draft", () => state.report.status === "awaiting_approval" && state.report.revision === 1, 300_000);
console.log(`\n${state.report.markdown}\n`);
send({ type: "review", decision: "approve" });
await until("published", () => state.report.status === "published");
send({ type: "reset" });
await until("cleaned up", () => state.timeline.length === 0);
socket.onerror = null; // Errors while closing are not failures.
socket.close();
