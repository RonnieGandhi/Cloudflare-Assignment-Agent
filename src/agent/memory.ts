import type { ChatMessage } from "../ai/llm";

type Sql = <T = Record<string, string | number | boolean | null>>(
  strings: TemplateStringsArray,
  ...values: (string | number | boolean | null)[]
) => T[];

export type StoredMessage = { id: number; role: "user" | "assistant"; content: string };

/** Keeps the newest messages that fit the character budget, always at least the last one. */
export function fitToBudget(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  let used = 0;
  let start = messages.length;
  while (start > 0) {
    used += messages[start - 1].content.length;
    if (used > maxChars && start < messages.length) break;
    start--;
  }
  return messages.slice(start);
}

/** Conversation history, rolling summary and rate-limit window in the agent's SQLite. */
export class ConversationMemory {
  constructor(private sql: Sql) {}

  init() {
    this.sql`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, content TEXT NOT NULL)`;
    this.sql`CREATE TABLE IF NOT EXISTS summary (
      one INTEGER PRIMARY KEY CHECK (one = 1), text TEXT NOT NULL, up_to INTEGER NOT NULL)`;
    this.sql`CREATE TABLE IF NOT EXISTS hits (at INTEGER NOT NULL)`;
  }

  add(role: StoredMessage["role"], content: string) {
    const [row] = this.sql<{ id: number }>`
      INSERT INTO messages (role, content) VALUES (${role}, ${content}) RETURNING id`;
    return row.id;
  }

  /** The user message still waiting for a reply, if `id` is the latest message. */
  unanswered(id: number) {
    const [last] = this.latest(1);
    return last?.id === id && last.role === "user" ? last.content : null;
  }

  /** Latest messages in chronological order, for display. */
  latest(limit: number) {
    return this.sql<StoredMessage>`SELECT id, role, content FROM messages ORDER BY id DESC LIMIT ${limit}`.reverse();
  }

  summary() {
    const [row] = this.sql<{ text: string; up_to: number }>`SELECT text, up_to FROM summary`;
    return { text: row?.text ?? "", upTo: row?.up_to ?? 0 };
  }

  setSummary(text: string, upTo: number) {
    this.sql`INSERT OR REPLACE INTO summary VALUES (1, ${text}, ${upTo})`;
  }

  unsummarized() {
    const { upTo } = this.summary();
    return this.sql<StoredMessage>`SELECT id, role, content FROM messages WHERE id > ${upTo} ORDER BY id`;
  }

  userNotes(maxChars: number) {
    return this.latest(60)
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .join("\n")
      .slice(-maxChars);
  }

  /** Sliding-window rate limit. Returns false when the window is full. */
  takeToken(limit: number, windowMs: number, now = Date.now()) {
    this.sql`DELETE FROM hits WHERE at <= ${now - windowMs}`;
    const [{ n }] = this.sql<{ n: number }>`SELECT COUNT(*) AS n FROM hits`;
    if (n >= limit) return false;
    this.sql`INSERT INTO hits VALUES (${now})`;
    return true;
  }

  clear() {
    this.sql`DELETE FROM messages`;
    this.sql`DELETE FROM summary`;
  }
}
