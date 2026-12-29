export type TimelineEvent = { time: string; description: string };

export type ReportStatus =
  | "none"
  | "drafting"
  | "awaiting_approval"
  | "publishing"
  | "published"
  | "rejected"
  | "failed";

export type IncidentState = {
  title: string;
  severity: "SEV1" | "SEV2" | "SEV3" | "unknown";
  timeline: TimelineEvent[];
  report: { status: ReportStatus; step: string; markdown: string; instanceId: string };
};

export type PostmortemParams = { title: string; severity: string; timeline: string; notes: string };

export const formatTimeline = (events: TimelineEvent[]) =>
  events.map((e) => `- ${e.time || "(time unknown)"}: ${e.description}`).join("\n");
