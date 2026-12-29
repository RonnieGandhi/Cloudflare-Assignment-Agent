// Sends a signed test alert:  npm run send-alert -- firing   (or: resolved)
//   BASE_URL, WEBHOOK_SECRET and ALERT_KEY override the local defaults.
import { createHmac } from "node:crypto";

const status = process.argv[2] === "resolved" ? "resolved" : "firing";
const body = JSON.stringify({
  id: crypto.randomUUID(),
  alertKey: process.env.ALERT_KEY ?? "checkout-5xx",
  status,
  severity: "critical",
  title: "Checkout 5xx rate above 5%",
  description: "HTTP 500 errors on POST /checkout right after a deploy",
  startsAt: new Date().toISOString()
});
const timestamp = Math.floor(Date.now() / 1000);
const secret = process.env.WEBHOOK_SECRET ?? "local-mock-secret";

const response = await fetch(new URL("/webhooks/alerts", process.env.BASE_URL ?? "http://localhost:8787"), {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Scribe-Timestamp": String(timestamp),
    "X-Scribe-Signature": `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`
  },
  body
});
console.log(response.status, await response.text());
if (!response.ok) process.exit(1);
