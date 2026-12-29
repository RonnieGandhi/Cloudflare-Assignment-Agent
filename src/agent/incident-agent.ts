import {
  Agent,
  type Connection,
  type ConnectionContext,
  type FiberRecoveryContext,
  type WSMessage
} from "agents";
import { completeJson, completeText, readTokens, streamCompletion, type ChatMessage } from "../ai/llm";
import { copilotPrompt, data, extractionPrompt, SUMMARY_PROMPT } from "../ai/prompts";
import { extractionSchema } from "../ai/schemas";
import { alertEvent, alertSeverity, type Alert } from "../integrations/alerts";
import { registry, type Match } from "../registry/incident-registry";
import { escalate, fromMessage } from "../shared/severity";
import { appendAlertEvent, formatTimeline, mergeEvents } from "../shared/timeline";
import {
  MAX_REVISIONS,
  type IncidentSnapshot,
  type IncidentState,
  type PostmortemParams,
  type Report,
  type ReviewDecision,
  type Severity
} from "../shared/types";
import { ConversationMemory, fitToBudget } from "./memory";
import { clientMessageSchema, type ClientMessage } from "./protocol";

const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;
const HISTORY_CHAR_BUDGET = 12_000;
const COMPACT_AFTER = 24;
const KEEP_VERBATIM = 12;
const CHECK_IN_SECONDS: Record<Severity, number> = { SEV1: 15 * 60, SEV2: 30 * 60, SEV3: 0, unknown: 0 };
const NO_REPORT: Report = { status: "none", step: "", markdown: "", instanceId: "", revision: 0, warnings: [] };

export class IncidentAgent extends Agent<Env, IncidentState> {
  initialState: IncidentState = {
    title: "",
    severity: "unknown",
    status: "open",
    timeline: [],
    sources: [],
    report: NO_REPORT
  };

  private memory = new ConversationMemory(this.sql.bind(this));
  private turns: Promise<unknown> = Promise.resolve();

  onStart() {
    this.memory.init();
  }

  // State is written by the server only; browsers get a read-only copy.
  validateStateChange(_next: IncidentState, source: Connection | "server") {
    if (source !== "server") throw new Error("State is read-only");
  }

  // A share link may only ever remove rights, so the query parameter is safe to trust here.
  // The Worker has already verified the token for visitors who are not signed in.
  shouldConnectionBeReadonly(_connection: Connection, ctx: ConnectionContext) {
    return new URL(ctx.request.url).searchParams.has("view");
  }

  onConnect(connection: Connection) {
    connection.send(JSON.stringify({ type: "history", messages: this.memory.latest(100) }));
  }

  async onMessage(connection: Connection, raw: WSMessage) {
    if (typeof raw !== "string") return;
    try {
      if (this.isConnectionReadonly(connection)) throw new Error("This is a read-only link.");
      const parsed = clientMessageSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid message");
      await this.dispatch(parsed.data);
    } catch (error) {
      console.error(error);
      connection.send(
        JSON.stringify({ type: "error", message: error instanceof Error ? error.message : "Request failed" })
      );
    }
  }

  private async dispatch(message: ClientMessage) {
    const costsInference = message.type === "chat" || message.type === "postmortem" || message.type === "review";
    if (costsInference && !this.memory.takeToken(RATE_LIMIT, RATE_WINDOW_MS)) {
      throw new Error("Too many requests. Wait a minute and try again.");
    }
    switch (message.type) {
      case "chat":
        return this.serialize(() => this.chat(message.text));
      case "postmortem":
        return this.startPostmortem();
      case "review":
        return this.review({ decision: message.decision, feedback: message.feedback });
      case "remove_event":
        this.setState({ ...this.state, timeline: this.state.timeline.filter((e) => e.id !== message.id) });
        return;
      case "set_status":
        return this.setStatus(message.status);
      case "reset":
        return this.serialize(() => this.resetIncident());
    }
  }

  /** Runs tasks one at a time so replies never interleave and reset cannot race a reply. */
  private serialize(task: () => Promise<void>) {
    const result = this.turns.then(task);
    this.turns = result.catch(() => {});
    return result;
  }

  private async chat(text: string) {
    const messageId = this.memory.add("user", text);
    this.broadcast(JSON.stringify({ type: "user", content: text }));
    // A fiber is recorded in SQLite: if the object restarts mid-reply, onFiberRecovered runs.
    await this.runFiber("reply", async (fiber) => {
      fiber.stash({ messageId });
      await this.answer(text);
    });
  }

  async onFiberRecovered(fiber: FiberRecoveryContext) {
    if (fiber.name !== "reply") return;
    const { messageId } = (fiber.snapshot ?? {}) as { messageId?: number };
    if (messageId) await this.queue("resumeReply", messageId);
  }

  /** Queue callback: finishes a reply that a restart interrupted. */
  async resumeReply(messageId: number) {
    await this.serialize(async () => {
      const text = this.memory.unanswered(messageId);
      if (text) await this.answer(text);
    });
  }

  private async answer(text: string) {
    // Extraction, recall and compaction are enhancements: none of them may block the reply.
    await this.bestEffort("extraction", () => this.extract(text));
    const related = (await this.bestEffort("recall", () => this.recall(text))) ?? [];

    const messages: ChatMessage[] = [
      { role: "system", content: copilotPrompt(this.state, this.memory.summary().text, related) },
      ...fitToBudget(
        this.memory.unsummarized().map(({ role, content }) => ({ role, content })),
        HISTORY_CHAR_BUDGET
      )
    ];

    let reply = "";
    try {
      for await (const token of readTokens(await streamCompletion(this.env, messages))) {
        reply += token;
        this.broadcast(JSON.stringify({ type: "token", text: token }));
      }
    } finally {
      if (reply) this.memory.add("assistant", reply);
      this.broadcast(JSON.stringify({ type: "reply_end" }));
    }

    await this.bestEffort("compaction", () => this.compact());
    await this.scheduleCheckIn();
    await this.syncRegistry();
  }

  private async bestEffort<T>(label: string, task: () => Promise<T>): Promise<T | undefined> {
    try {
      return await task();
    } catch (error) {
      console.warn(`${label} failed`, error);
    }
  }

  private async extract(text: string) {
    const facts = await completeJson(
      this.env,
      extractionSchema,
      extractionPrompt(formatTimeline(this.state.timeline)),
      text
    );
    this.setState({
      ...this.state,
      title: this.state.title || facts.title || "",
      severity: fromMessage(this.state.severity, facts.severity, text),
      timeline: mergeEvents(this.state.timeline, facts.events)
    });
  }

  private async recall(text: string): Promise<Match[]> {
    const query = [this.state.title, text].join("\n");
    const matches = (await registry(this.env).search(query, { exclude: this.name })) as Match[];
    this.setState({ ...this.state, sources: matches.map(({ text: _, ...source }) => source) });
    return matches;
  }

  /** Folds older turns into a rolling summary so long incidents stay within the context window. */
  private async compact() {
    const pending = this.memory.unsummarized();
    if (pending.length <= COMPACT_AFTER) return;
    const older = pending.slice(0, -KEEP_VERBATIM);
    const transcript = older.map((m) => `${m.role}: ${m.content}`).join("\n").slice(-12_000);
    const summary = await completeText(
      this.env,
      SUMMARY_PROMPT,
      `${data("previous-summary", this.memory.summary().text)}\n${data("transcript", transcript)}`
    );
    this.memory.setSummary(summary, older.at(-1)!.id);
  }

  private async cancelCheckIns() {
    for (const schedule of await this.listSchedules()) {
      if (schedule.callback === "checkIn") await this.cancelSchedule(schedule.id);
    }
  }

  /** One nudge per quiet period: every new message pushes it back. */
  private async scheduleCheckIn() {
    await this.cancelCheckIns();
    const delay = CHECK_IN_SECONDS[this.state.severity];
    if (delay && this.state.status === "open") await this.schedule(delay, "checkIn");
  }

  /** Invoked by the Durable Object alarm, even if nobody is connected. */
  async checkIn() {
    if (this.state.status !== "open") return;
    const minutes = CHECK_IN_SECONDS[this.state.severity] / 60;
    const content = `No updates for ${minutes} minutes on this ${this.state.severity}. What is the current impact, and has anything changed? Consider posting a stakeholder update.`;
    this.memory.add("assistant", content);
    this.broadcast(JSON.stringify({ type: "assistant", content }));
  }

  private async setStatus(status: IncidentState["status"]) {
    if (status === this.state.status) return;
    this.setState({ ...this.state, status });
    if (status === "resolved") await this.cancelCheckIns();
    else await this.scheduleCheckIn();
    await this.syncRegistry();
  }

  private async syncRegistry() {
    if (this.state.timeline.length === 0) return;
    const { title, severity, status } = this.state;
    await this.bestEffort("registry sync", async () => {
      await registry(this.env).upsertIncident({ id: this.name, title, severity, status });
    });
  }

  /** RPC from the webhook. The queue persists the alert and retries processing. */
  async queueAlert(alert: Alert) {
    await this.queue("processAlert", alert, { retry: { maxAttempts: 5 } });
  }

  /** Queue callback. Safe to run twice: a repeated event is detected and ignored. */
  async processAlert(alert: Alert) {
    await this.serialize(async () => {
      const timeline = appendAlertEvent(this.state.timeline, alertEvent(alert));
      if (timeline === this.state.timeline) return;
      this.setState({
        ...this.state,
        timeline,
        title: this.state.title || alert.title,
        // Alerts may raise severity but never lower what a person or an earlier alert set.
        severity: escalate(this.state.severity, alertSeverity(alert.severity))
      });
      // Recovery is reported, not acted on: a person decides when the impact is over.
      const content =
        alert.status === "firing"
          ? `Alert firing: ${alert.title}. What impact are you seeing?`
          : `Alert recovered: ${alert.title}. Confirm the impact is over, then mark the incident resolved.`;
      this.memory.add("assistant", content);
      this.broadcast(JSON.stringify({ type: "assistant", content }));
      await this.bestEffort("recall", () => this.recall(`${alert.title} ${alert.description ?? ""}`));
      await this.scheduleCheckIn();
      await this.syncRegistry();
    });
  }

  private record(event: { time: string; description: string }) {
    const timeline = mergeEvents(this.state.timeline, [event]);
    if (timeline.at(-1)?.id === this.state.timeline.at(-1)?.id) return false;
    this.setState({ ...this.state, timeline });
    return true;
  }

  /** RPC from the MCP server. */
  async addEvent(event: { time: string; description: string }) {
    if (this.state.status !== "open" || !this.record(event)) return false;
    await this.syncRegistry();
    return true;
  }

  /** RPC from the MCP server. Drafts are left out until a person approves them. */
  snapshot(): IncidentSnapshot {
    const { title, severity, status, timeline, report } = this.state;
    return { title, severity, status, timeline, postmortem: report.status === "published" ? report.markdown : null };
  }

  private async startPostmortem() {
    const { status } = this.state.report;
    if (status === "drafting" || status === "awaiting_approval" || status === "publishing") {
      throw new Error("A postmortem is already in progress.");
    }
    if (this.state.timeline.length === 0) throw new Error("Describe what happened first; the timeline is empty.");

    const summary = this.memory.summary().text;
    const params: PostmortemParams = {
      incidentId: this.name,
      title: this.state.title || "Untitled incident",
      severity: this.state.severity,
      timeline: formatTimeline(this.state.timeline),
      notes: [summary, this.memory.userNotes(8000)].filter(Boolean).join("\n")
    };
    // The ID is stored before the workflow starts so early callbacks are not discarded.
    const instanceId = crypto.randomUUID();
    this.setReport({ ...NO_REPORT, status: "drafting", step: "Queued", instanceId });
    try {
      await this.runWorkflow("POSTMORTEM_WORKFLOW", params, { id: instanceId });
    } catch (error) {
      this.setReport({ status: "failed", step: "Could not start" });
      throw error;
    }
  }

  private async review({ decision, feedback }: ReviewDecision) {
    const previous = this.state.report;
    if (previous.status !== "awaiting_approval") throw new Error("There is no draft waiting for review.");
    if (decision === "revise") {
      if (!feedback) throw new Error("Say what should change.");
      if (previous.revision >= MAX_REVISIONS) throw new Error("Revision limit reached. Approve or discard the draft.");
    }
    // Updated before the event is sent so a double click cannot deliver two decisions.
    this.setReport(
      {
        approve: { status: "publishing", step: "Publishing" },
        reject: { status: "rejected", step: "Discarded" },
        revise: { status: "drafting", step: "Revising" }
      }[decision] as Partial<Report>
    );
    try {
      await this.sendWorkflowEvent("POSTMORTEM_WORKFLOW", previous.instanceId, {
        type: "review",
        payload: { decision, feedback }
      });
    } catch (error) {
      this.setReport(previous);
      throw error;
    }
  }

  private async resetIncident() {
    const { status, instanceId } = this.state.report;
    if (status === "drafting" || status === "awaiting_approval") {
      await this.bestEffort("terminate", () => this.terminateWorkflow(instanceId));
    }
    await this.cancelCheckIns();
    this.memory.clear();
    this.setState(this.initialState);
    await this.bestEffort("registry remove", async () => {
      await registry(this.env).remove(this.name);
    });
    this.broadcast(JSON.stringify({ type: "history", messages: [] }));
  }

  private setReport(patch: Partial<Report>) {
    this.setState({ ...this.state, report: { ...this.state.report, ...patch } });
  }

  private isCurrent(instanceId: string) {
    return this.state.report.instanceId === instanceId;
  }

  /** Called by the workflow over RPC. */
  saveDraft(instanceId: string, markdown: string, warnings: string[], revision: number) {
    if (!this.isCurrent(instanceId)) return;
    this.setReport({ status: "awaiting_approval", step: "Waiting for your review", markdown, warnings, revision });
  }

  /** Called by the workflow over RPC. Returns false if the draft was superseded. */
  async publish(instanceId: string) {
    if (!this.isCurrent(instanceId)) return false;
    this.setReport({ status: "published", step: "Published" });
    this.setState({ ...this.state, status: "resolved" });
    await this.cancelCheckIns();
    await this.syncRegistry();
    return true;
  }

  async onWorkflowProgress(_name: string, instanceId: string, progress: unknown) {
    const { step } = progress as { step: string };
    if (this.isCurrent(instanceId) && this.state.report.status === "drafting") this.setReport({ step });
  }

  async onWorkflowError(_name: string, instanceId: string, error: string) {
    console.warn("Workflow ended with error", instanceId, error);
    if (this.isCurrent(instanceId) && this.state.report.status !== "rejected") {
      this.setReport({ status: "failed", step: "Failed or review window expired. You can generate it again." });
    }
  }
}
