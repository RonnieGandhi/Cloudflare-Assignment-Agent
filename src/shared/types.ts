export type Severity = "SEV1" | "SEV2" | "SEV3" | "unknown";

export type TimelineEvent = { id: string; time: string; description: string };

export type ReportStatus =
  | "none"
  | "drafting"
  | "awaiting_approval"
  | "publishing"
  | "published"
  | "rejected"
  | "failed";

export type Report = {
  status: ReportStatus;
  step: string;
  markdown: string;
  instanceId: string;
  revision: number;
  warnings: string[];
};

export type Source = { id: string; kind: "postmortem" | "runbook"; title: string; score: number };

export type IncidentState = {
  title: string;
  severity: Severity;
  status: "open" | "resolved";
  timeline: TimelineEvent[];
  sources: Source[];
  report: Report;
};

export type IncidentSummary = {
  id: string;
  title: string;
  severity: Severity;
  status: IncidentState["status"];
  updatedAt: number;
};

export type IncidentSnapshot = Pick<IncidentState, "title" | "severity" | "status" | "timeline"> & {
  postmortem: string | null;
};

export type ReviewDecision = { decision: "approve" | "reject" | "revise"; feedback?: string };

export type PostmortemParams = {
  incidentId: string;
  title: string;
  severity: Severity;
  timeline: string;
  notes: string;
};

export const MAX_REVISIONS = 3;
