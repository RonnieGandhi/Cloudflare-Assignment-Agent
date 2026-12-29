import { DurableObject } from "cloudflare:workers";
import { embed } from "./ai/llm";
import { RUNBOOKS } from "./knowledge/runbooks";
import type { IncidentSummary, Source } from "./shared/types";

export type Match = Source & { text: string };
type Doc = { id: string; kind: Source["kind"]; title: string; text: string };

export function cosine(a: number[], b: number[]) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

/**
 * Single shared object: the incident list and the searchable knowledge base.
 * Search is a linear scan over SQLite rows, which is fine for thousands of documents;
 * beyond that this is the seam where Vectorize would go.
 */
export class IncidentRegistry extends DurableObject<Env> {
  private seeding?: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, severity TEXT NOT NULL, status TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, embedding TEXT NOT NULL);
    `);
  }

  upsertIncident({ id, title, severity, status }: Omit<IncidentSummary, "updatedAt">) {
    this.ctx.storage.sql.exec(
      `INSERT INTO incidents VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, severity = excluded.severity,
         status = excluded.status, updated_at = excluded.updated_at`,
      id,
      title,
      severity,
      status,
      Date.now()
    );
  }

  listIncidents(): IncidentSummary[] {
    return this.ctx.storage.sql
      .exec(`SELECT id, title, severity, status, updated_at AS updatedAt FROM incidents ORDER BY updated_at DESC LIMIT 50`)
      .toArray() as unknown as IncidentSummary[];
  }

  async indexDocument({ id, kind, title, text }: Doc) {
    const [vector] = await embed(this.env, [`${title}\n${text}`.slice(0, 2000)]);
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO documents VALUES (?, ?, ?, ?, ?)`,
      id,
      kind,
      title,
      text,
      JSON.stringify(vector)
    );
  }

  remove(id: string) {
    this.ctx.storage.sql.exec(`DELETE FROM incidents WHERE id = ?`, id);
    this.ctx.storage.sql.exec(`DELETE FROM documents WHERE id = ?`, id);
  }

  async search(query: string, { exclude, limit = 2 }: { exclude?: string; limit?: number } = {}): Promise<Match[]> {
    await this.seedRunbooks();
    const [vector] = await embed(this.env, [query.slice(0, 2000)]);
    const minimum = Number(this.env.MIN_SIMILARITY);
    return this.ctx.storage.sql
      .exec<Doc & { embedding: string }>(`SELECT * FROM documents WHERE id != ?`, exclude ?? "")
      .toArray()
      .map(({ embedding, ...doc }) => ({ ...doc, score: cosine(vector, JSON.parse(embedding)) }))
      .filter((match) => match.score >= minimum)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  private seedRunbooks() {
    this.seeding ??= (async () => {
      const present = new Set(
        this.ctx.storage.sql.exec<{ id: string }>(`SELECT id FROM documents WHERE kind = 'runbook'`).toArray().map((r) => r.id)
      );
      for (const runbook of RUNBOOKS) {
        if (!present.has(runbook.id)) await this.indexDocument({ ...runbook, kind: "runbook" });
      }
    })().catch((error) => {
      this.seeding = undefined;
      throw error;
    });
    return this.seeding;
  }
}

export const registry = (env: Env) => env.REGISTRY.getByName("global");
