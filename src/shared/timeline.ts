import type { TimelineEvent } from "./types";

export const formatTimeline = (events: TimelineEvent[]) =>
  events.map((e) => `- ${e.time || "(time unknown)"}: ${e.description}`).join("\n");

const fingerprint = (e: { time: string; description: string }) =>
  `${e.time}|${e.description}`.toLowerCase().replace(/[^a-z0-9|:]+/g, " ").trim();

/**
 * Alert systems re-send while a condition lasts, so an alert is recorded only when it differs
 * from the latest alert entry. A change of status or severity, including flapping, is kept.
 */
export function appendAlertEvent(
  timeline: TimelineEvent[],
  event: { time: string; description: string },
  max = 100
): TimelineEvent[] {
  const latest = timeline.findLast((e) => e.description.startsWith("[alert "));
  if (latest?.description === event.description) return timeline;
  return [...timeline, { id: crypto.randomUUID(), ...event }].slice(-max);
}

/** Appends events that are not already present, keeping the newest `max`. */
export function mergeEvents(
  existing: TimelineEvent[],
  incoming: { time: string; description: string }[],
  max = 100,
  newId: () => string = () => crypto.randomUUID()
): TimelineEvent[] {
  const seen = new Set(existing.map(fingerprint));
  const merged = [...existing];
  for (const event of incoming) {
    const key = fingerprint(event);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ id: newId(), time: event.time, description: event.description });
  }
  return merged.slice(-max);
}
