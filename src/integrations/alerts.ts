import { z } from "zod";
import type { Severity } from "../shared/types";

const MAX_BODY_BYTES = 16_384;
const MAX_SKEW_SECONDS = 300;

export const alertSchema = z.object({
  id: z.string().min(1).max(100),
  alertKey: z.string().min(1).max(200),
  status: z.enum(["firing", "resolved"]),
  severity: z.enum(["critical", "warning", "info"]),
  title: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  startsAt: z.iso.datetime({ offset: true }).optional()
});

export type Alert = z.infer<typeof alertSchema>;

const SEVERITY: Record<Alert["severity"], Severity> = { critical: "SEV1", warning: "SEV2", info: "SEV3" };

export const alertSeverity = (severity: Alert["severity"]) => SEVERITY[severity];

export function alertEvent(alert: Alert, now = new Date()) {
  const at = alert.startsAt ? new Date(alert.startsAt) : now;
  const detail = alert.description ? `: ${alert.description}` : "";
  return {
    time: `${at.toISOString().slice(11, 16)} UTC`,
    description: `[alert ${alert.status}, ${alert.severity}] ${alert.title}${detail}`.slice(0, 300)
  };
}

const hmacKey = (secret: string, usage: "sign" | "verify") =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

export async function hmacHex(secret: string, message: string) {
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), new TextEncoder().encode(message));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time check of a hex HMAC-SHA256. */
export async function hmacVerify(secret: string, message: string, hex: string) {
  if (!/^[0-9a-f]{64}$/.test(hex)) return false;
  const signature = Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16));
  return crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), signature, new TextEncoder().encode(message));
}

/**
 * Accepts `X-Scribe-Signature: sha256=HMAC(secret, "<timestamp>.<body>")`. The timestamp is
 * signed so a captured request cannot be replayed later.
 */
export async function readSignedAlert(request: Request, secret: string): Promise<Alert | Response> {
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  const timestamp = request.headers.get("X-Scribe-Timestamp") ?? "";
  const signature = request.headers.get("X-Scribe-Signature")?.replace(/^sha256=/, "") ?? "";
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) <= MAX_SKEW_SECONDS;
  if (!fresh || !(await hmacVerify(secret, `${timestamp}.${body}`, signature))) {
    return new Response("Invalid signature", { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  const parsed = alertSchema.safeParse(json);
  return parsed.success ? parsed.data : new Response("Invalid alert", { status: 400 });
}
