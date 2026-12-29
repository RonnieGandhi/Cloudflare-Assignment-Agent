import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from "agents/workflows";
import type { IncidentAgent } from "./agent";
import { completeText } from "./llm";
import type { PostmortemParams } from "./types";

const RULES =
  " Write concise blameless markdown. Use only the facts provided. Where something is unknown, say so. Return only the section body, no heading.";

const RETRY = { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "2 minutes" } as const;

export class PostmortemWorkflow extends AgentWorkflow<IncidentAgent, PostmortemParams> {
  async run(event: AgentWorkflowEvent<PostmortemParams>, step: AgentWorkflowStep) {
    const { title, severity, timeline, notes } = event.payload;
    const facts = `Incident: ${title}\nSeverity: ${severity}\nTimeline:\n${timeline}\n\nEngineer notes:\n${notes}`;

    await this.reportProgress({ step: "Writing summary" });
    const summary = await step.do("summary", RETRY, () =>
      completeText(this.env, "Summarise the incident and its impact." + RULES, facts)
    );

    await this.reportProgress({ step: "Analysing root cause" });
    const rootCause = await step.do("root-cause", RETRY, () =>
      completeText(this.env, "Analyse the likely root cause, separating confirmed facts from hypotheses." + RULES, facts)
    );

    await this.reportProgress({ step: "Drafting action items" });
    const actions = await step.do("action-items", RETRY, () =>
      completeText(
        this.env,
        "List 3 to 5 concrete follow-up actions." + RULES,
        `${facts}\n\nRoot cause analysis:\n${rootCause}`
      )
    );

    const markdown = [
      `# Postmortem: ${title}`,
      `**Severity:** ${severity}`,
      `## Summary\n${summary}`,
      `## Timeline\n${timeline}`,
      `## Root cause\n${rootCause}`,
      `## Action items\n${actions}`
    ].join("\n\n");

    await step.do("save-draft", async () => {
      await this.agent.saveDraft(this.workflowId, markdown);
    });
    await this.waitForApproval(step, { timeout: "1 day" });
    await step.do("publish", async () => {
      await this.agent.publish(this.workflowId);
    });
  }
}
