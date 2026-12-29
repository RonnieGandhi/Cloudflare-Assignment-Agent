import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from "agents/workflows";
import type { IncidentAgent } from "../agent/incident-agent";
import { completeJson, completeText } from "../ai/llm";
import { data, GROUNDING_PROMPT, REVISION_PROMPT, SECTION_PROMPTS } from "../ai/prompts";
import { draftSchema, groundingSchema, type Draft } from "../ai/schemas";
import { registry, type Match } from "../registry/incident-registry";
import { MAX_REVISIONS, type PostmortemParams, type ReviewDecision } from "../shared/types";
import { renderPostmortem } from "./render";

const RETRY = { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "2 minutes" } as const;

/**
 * gather context -> draft sections (two in parallel) -> fact check -> human review loop -> publish.
 * Every model call is its own step, so a retry or restart never repeats finished work.
 */
export class PostmortemWorkflow extends AgentWorkflow<IncidentAgent, PostmortemParams> {
  async run(event: AgentWorkflowEvent<PostmortemParams>, step: AgentWorkflowStep) {
    const params = event.payload;
    const facts = [
      `Incident: ${params.title}`,
      `Severity: ${params.severity}`,
      data("timeline", params.timeline),
      data("engineer-notes", params.notes)
    ].join("\n");

    await this.reportProgress({ step: "Gathering related knowledge" });
    const related = await step.do("gather-context", RETRY, async () => {
      const matches = (await registry(this.env).search(`${params.title}\n${params.timeline}`, {
        exclude: params.incidentId,
        limit: 3
      })) as Match[];
      return matches.map((m) => data(m.title, m.text.slice(0, 1200))).join("\n");
    });
    const context = `${facts}\n\nRelated documents from other incidents:\n${related || "(none)"}`;

    await this.reportProgress({ step: "Drafting sections" });
    const [summary, rootCause] = await Promise.all([
      step.do("draft-summary", RETRY, () => completeText(this.env, SECTION_PROMPTS.summary, facts)),
      step.do("draft-root-cause", RETRY, () => completeText(this.env, SECTION_PROMPTS.rootCause, context))
    ]);
    const actionItems = await step.do("draft-action-items", RETRY, () =>
      completeText(this.env, SECTION_PROMPTS.actionItems, `${context}\n\n${data("root-cause", rootCause)}`)
    );
    let draft: Draft = { summary, rootCause, actionItems };

    await this.reportProgress({ step: "Checking the draft against the facts" });
    const checked = await step.do("grounding-check", RETRY, async () => {
      try {
        const { unsupportedClaims } = await completeJson(
          this.env,
          groundingSchema,
          GROUNDING_PROMPT,
          `${facts}\n${data("draft", JSON.stringify(draft))}`
        );
        return { claims: unsupportedClaims, failed: false };
      } catch (error) {
        console.warn("Fact check failed", error);
        return { claims: [] as string[], failed: true };
      }
    });
    let warnings: string[] = checked.failed ? ["The automatic fact check could not run. Review carefully."] : [];

    if (checked.claims.length) {
      const fixed = await step.do("grounding-fix", RETRY, () =>
        this.revise(facts, draft, `Remove or clearly hedge these unsupported claims:\n${checked.claims.join("\n")}`)
      );
      draft = fixed.draft;
      const outcome = fixed.ok ? "Fact check revised" : "Fact check could not fix";
      warnings = checked.claims.map((claim) => `${outcome}: ${claim}`);
    }

    for (let revision = 0; ; revision++) {
      await step.do(`save-draft-${revision}`, async () => {
        await this.agent.saveDraft(this.workflowId, renderPostmortem(params, draft), warnings, revision);
      });
      const { payload } = await step.waitForEvent<ReviewDecision>(`review-${revision}`, {
        type: "review",
        timeout: "1 day"
      });
      if (payload.decision === "reject") return { outcome: "rejected" };
      if (payload.decision === "approve") break;
      if (revision >= MAX_REVISIONS) throw new Error("Revision limit reached");

      await this.reportProgress({ step: "Revising" });
      const revised = await step.do(`revise-${revision}`, RETRY, () =>
        this.revise(facts, draft, payload.feedback ?? "")
      );
      draft = revised.draft;
      warnings = revised.ok ? [] : ["The revision could not be applied; this is the previous draft."];
    }

    const published = await step.do("publish", async () => this.agent.publish(this.workflowId));
    if (published) {
      await step.do("index-postmortem", RETRY, async () => {
        await registry(this.env).indexDocument({
          id: params.incidentId,
          kind: "postmortem",
          title: `Postmortem: ${params.title}`,
          text: renderPostmortem(params, draft)
        });
      });
    }
    return { outcome: published ? "published" : "superseded" };
  }

  private async revise(facts: string, draft: Draft, instructions: string) {
    try {
      const next = await completeJson(
        this.env,
        draftSchema,
        REVISION_PROMPT,
        `${facts}\n${data("draft", JSON.stringify(draft))}\n\nInstructions:\n${instructions}`,
        2000
      );
      return { draft: next, ok: true };
    } catch (error) {
      console.warn("Revision failed", error);
      return { draft, ok: false };
    }
  }
}
