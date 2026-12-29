import type { Severity } from "./types";

const RANK: Record<Severity, number> = { unknown: 0, SEV3: 1, SEV2: 2, SEV1: 3 };

/** The more severe of two levels. */
export const escalate = (current: Severity, next: Severity): Severity => (RANK[next] > RANK[current] ? next : current);

/**
 * Severity after a chat message. The model's reading may raise it, but lowering it requires the
 * engineer to name the level, so a casual remark cannot quietly downgrade a SEV1.
 */
export function fromMessage(current: Severity, extracted: Severity | undefined, message: string): Severity {
  if (!extracted || extracted === "unknown") return current;
  return new RegExp(`\\b${extracted}\\b`, "i").test(message) ? extracted : escalate(current, extracted);
}
