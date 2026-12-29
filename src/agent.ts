import { Agent, type Connection, type WSMessage } from "agents";
import { extractFacts, readTokens, streamCompletion, type ChatMessage } from "./llm";
import { formatTimeline, type IncidentState, type PostmortemParams } from "./types";

const MAX_MESSAGE_CHARS = 4000;
const HISTORY_FOR_PROMPT = 16;
const MAX_TIMELINE = 100;

type ClientMessage = { type?: string; text?: unknown };

export class IncidentAgent extends Agent<Env, IncidentState> {
  initialState: IncidentState = {
    title: "",
    severity: "unknown",
    timeline: [],
    report: { status: "none", step: "", markdown: "", instanceId: "" }
  };

  private turns: Promise<void> = Promise.resolve();

  onStart() {
    this.sql`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, content TEXT NOT NULL)`;
  }

  // State is written by the server only; browsers get a read-only copy.
  validateStateChange(_next: IncidentState, source: Connection | "server") {
    if (source !== "server") throw new Error("State is read-only");
  }

  onConnect(connection: Connection) {
    connection.send(JSON.stringify({ type: "history", messages: this.history(100) }));
  }

  async onMessage(connection: Connection, raw: WSMessage) {
    if (typeof raw !== "string") return;
    try {
      const message = JSON.parse(raw) as ClientMessage;
      if (message.type === "chat") {
        const text = typeof message.text === "string" ? message.text.trim() : "";
        if (!text) return;
        if (text.length > MAX_MESSAGE_CHARS) throw new Error(`Keep messages under ${MAX_MESSAGE_CHARS} characters.`);
        // Serialize turns so replies never interleave.
        const turn = this.turns.then(() => this.chat(text));
        this.turns = turn.catch(() => {});
        await turn;
      } else if (message.type === "postmortem") {
        await this.startPostmortem();
      } else if (message.type === "approve" || message.type === "reject") {
        await this.decide(message.type === "approve");
      } else if (message.type === "reset") {
        await this.reset();
      }
    } catch (error) {
      console.error(error);
      connection.send(
        JSON.stringify({ type: "error", message: error instanceof Error ? error.message : "Request failed" })
      );
    }
  }

  private history(limit: number) {
    return this.sql<ChatMessage>`SELECT role, content FROM messages ORDER BY id DESC LIMIT ${limit}`.reverse();
  }

  private async chat(text: string) {
    this.sql`INSERT INTO messages (role, content) VALUES ('user', ${text})`;
    this.broadcast(JSON.stringify({ type: "user", content: text }));

    // Extraction is best-effort: a bad model response must not block the reply.
    try {
      const facts = await extractFacts(this.env, formatTimeline(this.state.timeline), text);
      this.setState({
        ...this.state,
        title: this.state.title || facts.title || "",
        severity: facts.severity && facts.severity !== "unknown" ? facts.severity : this.state.severity,
        timeline: [...this.state.timeline, ...facts.events].slice(-MAX_TIMELINE)
      });
    } catch (error) {
      console.warn("Fact extraction failed", error);
    }

    const messages: ChatMessage[] = [
      {
        role: "system",
        content:
          "You are Incident Scribe, a calm assistant helping an on-call engineer during a production incident. " +
          "Be brief. Suggest the next diagnostic step or ask for the one most important missing fact. " +
          "Do not invent facts.\n\n" +
          `Title: ${this.state.title || "(untitled)"}\nSeverity: ${this.state.severity}\n` +
          `Timeline:\n${formatTimeline(this.state.timeline) || "(empty)"}`
      },
      ...this.history(HISTORY_FOR_PROMPT)
    ];

    let reply = "";
    try {
      for await (const token of readTokens(await streamCompletion(this.env, messages))) {
        reply += token;
        this.broadcast(JSON.stringify({ type: "token", text: token }));
      }
    } finally {
      if (reply) this.sql`INSERT INTO messages (role, content) VALUES ('assistant', ${reply})`;
      this.broadcast(JSON.stringify({ type: "reply_end" }));
    }
  }

  private async startPostmortem() {
    const { status } = this.state.report;
    if (status === "drafting" || status === "awaiting_approval" || status === "publishing") {
      throw new Error("A postmortem is already in progress.");
    }
    if (this.state.timeline.length === 0) throw new Error("Describe what happened first; the timeline is empty.");

    const params: PostmortemParams = {
      title: this.state.title || "Untitled incident",
      severity: this.state.severity,
      timeline: formatTimeline(this.state.timeline),
      notes: this.history(30)
        .filter((m) => m.role === "user")
        .map((m) => m.content)
        .join("\n")
        .slice(-8000)
    };
    // The ID is stored before the workflow starts so early callbacks are not discarded.
    const instanceId = crypto.randomUUID();
    this.setReport({ status: "drafting", step: "Queued", markdown: "", instanceId });
    try {
      await this.runWorkflow("POSTMORTEM_WORKFLOW", params, { id: instanceId });
    } catch (error) {
      this.setReport({ status: "failed", step: "Could not start" });
      throw error;
    }
  }

  private async decide(approved: boolean) {
    const { status, instanceId } = this.state.report;
    if (status !== "awaiting_approval") throw new Error("There is no draft waiting for review.");
    this.setReport(approved ? { status: "publishing", step: "Publishing" } : { status: "rejected", step: "Discarded" });
    try {
      if (approved) await this.approveWorkflow(instanceId);
      else await this.rejectWorkflow(instanceId, { reason: "Rejected by reviewer" });
    } catch (error) {
      this.setReport({ status: "awaiting_approval", step: "Waiting for your review" });
      throw error;
    }
  }

  private async reset() {
    const { status, instanceId } = this.state.report;
    if (status === "drafting" || status === "awaiting_approval") {
      await this.terminateWorkflow(instanceId).catch((error) => console.warn(error));
    }
    this.sql`DELETE FROM messages`;
    this.setState(this.initialState);
    this.broadcast(JSON.stringify({ type: "history", messages: [] }));
  }

  private setReport(patch: Partial<IncidentState["report"]>) {
    this.setState({ ...this.state, report: { ...this.state.report, ...patch } });
  }

  private isCurrent(instanceId: string) {
    return this.state.report.instanceId === instanceId;
  }

  /** Called by the workflow over RPC. */
  saveDraft(instanceId: string, markdown: string) {
    if (this.isCurrent(instanceId)) {
      this.setReport({ status: "awaiting_approval", step: "Waiting for your review", markdown });
    }
  }

  /** Called by the workflow over RPC. */
  publish(instanceId: string) {
    if (this.isCurrent(instanceId)) this.setReport({ status: "published", step: "Published" });
  }

  async onWorkflowProgress(_name: string, instanceId: string, progress: unknown) {
    const { step } = progress as { step: string };
    if (this.isCurrent(instanceId) && this.state.report.status === "drafting") this.setReport({ step });
  }

  async onWorkflowError(_name: string, instanceId: string, error: string) {
    console.warn("Workflow ended with error", instanceId, error);
    if (this.isCurrent(instanceId) && this.state.report.status !== "rejected") {
      this.setReport({ status: "failed", step: "Failed. You can generate it again." });
    }
  }
}
