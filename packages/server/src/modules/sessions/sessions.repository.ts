import { Injectable } from "@nestjs/common";
import { DatabaseService, now } from "../database";

export type SessionState = "created" | "active" | "closing" | "closed" | "expired" | "failed";
/** What closing did: open while it runs, then committed, nothing to commit, kept on a side branch, fixed later, or failed. */
export type SessionChanges = "open" | "committed" | "none" | "unmerged" | "fixed" | "failed";

export interface SessionRow {
  id: string; state: SessionState; branch: string; container_id: string | null; workspace: string;
  base_commit: string | null; git_token_hash: string; user_id: string; token_id: string; created_ip: string | null;
  purpose: string | null; read_only: number; created_at: string; last_activity_at: string;
  closed_at: string | null; close_reason: string | null;
  kb_id: string | null; changes: SessionChanges; commit_sha: string | null;
  unmerged_branch: string | null; source_branch: string | null; main_at_open: string | null;
}

/** A session row joined with the names a reader wants. */
export interface SessionRecord extends SessionRow { user_name: string; user_email: string | null; token_label: string; kb_slug: string | null; kb_name: string | null }

const SELECT = `SELECT s.*, u.name AS user_name, u.email AS user_email, t.label AS token_label, k.slug AS kb_slug, k.name AS kb_name
  FROM sessions s LEFT JOIN knowledge_bases k ON k.id = s.kb_id JOIN users u ON u.id = s.user_id JOIN tokens t ON t.id = s.token_id`;

/** All SQL for the sessions table lives here. */
@Injectable()
export class SessionsRepository {
  constructor(private readonly db: DatabaseService) {}

  insert(r: Pick<SessionRow, "id" | "branch" | "workspace" | "user_id" | "token_id" | "created_ip" | "purpose" | "read_only" | "kb_id" | "source_branch">): void {
    const ts = now();
    // git_token_hash is a v1 column (a sandbox pushed with it) that cannot be dropped from an upgraded
    // database; it must be unique and not null, so new sessions get a value no token can produce.
    this.db.conn.prepare(`INSERT INTO sessions
      (id, state, branch, workspace, git_token_hash, user_id, token_id, created_ip, purpose, read_only, kb_id, source_branch, created_at, last_activity_at)
      VALUES (?, 'created', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(r.id, r.branch, r.workspace, `retired:${r.id}`, r.user_id, r.token_id, r.created_ip, r.purpose, r.read_only, r.kb_id, r.source_branch, ts, ts);
  }

  /** The session whose commit sits on this side branch, if it is still flagged. */
  byUnmergedBranch(branch: string): SessionRecord | undefined {
    return this.db.conn.prepare(`${SELECT} WHERE s.unmerged_branch = ? AND s.changes = 'unmerged'`).get(branch) as unknown as SessionRecord | undefined;
  }

  setChanges(id: string, changes: SessionChanges, extra: { commit_sha?: string | null; unmerged_branch?: string | null } = {}): void {
    this.db.conn.prepare("UPDATE sessions SET changes = ?, commit_sha = COALESCE(?, commit_sha), unmerged_branch = COALESCE(?, unmerged_branch) WHERE id = ?")
      .run(changes, extra.commit_sha ?? null, extra.unmerged_branch ?? null, id);
  }

  get(id: string): SessionRecord | undefined {
    return this.db.conn.prepare(`${SELECT} WHERE s.id = ?`).get(id) as unknown as SessionRecord | undefined;
  }

  list(opts: { all?: boolean; userId?: string; limit?: number } = {}): SessionRecord[] {
    const where: string[] = []; const params: (string | number)[] = [];
    if (!opts.all) where.push("s.state IN ('created','active')");
    if (opts.userId) { where.push("s.user_id = ?"); params.push(opts.userId); }
    params.push(opts.limit ?? 500);
    const sql = `${SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY s.created_at DESC LIMIT ?`;
    return this.db.conn.prepare(sql).all(...params) as unknown as SessionRecord[];
  }

  /** A page of sessions, newest first, filtered. `userId` limits to one person's. */
  search(f: { userId?: string; person?: string; state?: "open" | "closed"; kb?: string; changes?: string; from?: string; to?: string; page: number; perPage: number }): { items: SessionRecord[]; total: number } {
    const where: string[] = []; const params: (string | number)[] = [];
    if (f.userId) { where.push("s.user_id = ?"); params.push(f.userId); }
    if (f.person) { where.push("(lower(COALESCE(u.email, u.name)) LIKE ?)"); params.push(`%${f.person.toLowerCase()}%`); }
    if (f.state === "open") where.push("s.state IN ('created','active')");
    if (f.state === "closed") where.push("s.state NOT IN ('created','active')");
    if (f.kb) { where.push("k.slug = ?"); params.push(f.kb); }
    if (f.changes) { where.push("s.changes = ?"); params.push(f.changes); }
    if (f.from) { where.push("s.created_at >= ?"); params.push(f.from); }
    if (f.to) { where.push("s.created_at <= ?"); params.push(f.to); }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (this.db.conn.prepare(`SELECT COUNT(*) AS n FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN knowledge_bases k ON k.id = s.kb_id ${w}`).get(...params) as { n: number }).n;
    const items = this.db.conn.prepare(`${SELECT} ${w} ORDER BY s.created_at DESC, s.id LIMIT ? OFFSET ?`).all(...params, f.perPage, (f.page - 1) * f.perPage) as unknown as SessionRecord[];
    return { items, total };
  }

  /** Remove ended sessions older than `iso`; their audit events must already be gone. */
  purgeEndedBefore(iso: string): number {
    return this.db.conn.prepare("DELETE FROM sessions WHERE state NOT IN ('created','active') AND COALESCE(closed_at, last_activity_at) < ? AND id NOT IN (SELECT session_id FROM audit_events)").run(iso).changes as number;
  }

  counts(): { active: number; total: number } {
    const r = this.db.conn.prepare("SELECT SUM(CASE WHEN state IN ('active','created') THEN 1 ELSE 0 END) AS active, COUNT(*) AS total FROM sessions").get() as { active: number | null; total: number };
    return { active: r.active ?? 0, total: r.total };
  }

  liveRows(): SessionRow[] {
    return this.db.conn.prepare("SELECT * FROM sessions WHERE state IN ('active','created','closing')").all() as unknown as SessionRow[];
  }

  idleSince(cutoffIso: string): SessionRow[] {
    return this.db.conn.prepare("SELECT * FROM sessions WHERE state = 'active' AND last_activity_at < ?").all(cutoffIso) as unknown as SessionRow[];
  }

  endedBefore(cutoffIso: string): SessionRow[] {
    return this.db.conn.prepare("SELECT * FROM sessions WHERE state IN ('failed','closed','expired') AND changes != 'failed' AND COALESCE(closed_at, last_activity_at) < ?").all(cutoffIso) as unknown as SessionRow[];
  }

  setState(id: string, state: SessionState, extra: Partial<Pick<SessionRow, "container_id" | "base_commit" | "main_at_open" | "closed_at" | "close_reason">> = {}): void {
    const cols = Object.keys(extra) as (keyof typeof extra)[];
    const sets = ["state = ?", ...cols.map((c) => `${c} = ?`)].join(", ");
    this.db.conn.prepare(`UPDATE sessions SET ${sets} WHERE id = ?`).run(state, ...cols.map((c) => extra[c] ?? null), id);
  }

  /** Take a session for ending, once: false if someone else already has (the close call and the idle reaper can meet). */
  claim(id: string, from: SessionState[]): boolean {
    return this.db.conn.prepare(`UPDATE sessions SET state = 'closing' WHERE id = ? AND state IN (${from.map(() => "?").join(",")})`).run(id, ...from).changes > 0;
  }

  touch(id: string): void {
    this.db.conn.prepare("UPDATE sessions SET last_activity_at = ? WHERE id = ?").run(now(), id);
  }
}
