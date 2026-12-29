import type { Draft } from "../ai/schemas";
import type { PostmortemParams } from "../shared/types";

/** The title, severity and timeline come from stored data; the model never rewrites them. */
export function renderPostmortem(
  { title, severity, timeline }: Pick<PostmortemParams, "title" | "severity" | "timeline">,
  draft: Draft
) {
  return [
    `# Postmortem: ${title}`,
    `**Severity:** ${severity}`,
    `## Summary\n${draft.summary}`,
    `## Timeline\n${timeline}`,
    `## Root cause\n${draft.rootCause}`,
    `## Action items\n${draft.actionItems}`
  ].join("\n\n");
}
