import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database";

export type TimelineKind = "sign-in" | "sign-in-refused" | "setup" | "session-opened" | "command" | "session-closed" | "session-failed" | "commit" | "commit-side-branch" | "backup" | "backup-failed";
export interface TimelineEntry { id: string; ts: string; kind: TimelineKind; person: string | null; knowledge_base: string | null; session: string | null; method: string | null; ip: string | null; detail: string | null; ok: boolean }

export const GROUPS: Record<string, TimelineKind[]> = {
  "sign-ins": ["sign-in", "sign-in-refused", "setup"],
  sessions: ["session-opened", "command", "session-closed", "session-failed"],
  commits: ["commit", "commit-side-branch"],
  backups: ["backup", "backup-failed"],
};

/** A backup's record is JSON; the log says it in words. */
function readable(kind: string, detail: string | null): string | null {
  if (kind !== "backup" || !detail) return detail;
  try {
    const d = JSON.parse(detail) as { key: string; bytes: number; knowledge_bases: number };
    const size = d.bytes < 1048576 ? `${Math.round(d.bytes / 1024)} KB` : `${(d.bytes / 1048576).toFixed(1)} MB`;
    return `${d.key.split("/").pop()} (${size}, ${d.knowledge_bases} knowledge base${d.knowledge_bases === 1 ? "" : "s"})`;
  } catch { return detail; }
}

export interface TimelineQuery { group?: string; person?: string; kb?: string; from?: string; to?: string; page: number; per_page: number }

/**
 * The activity log as one list: sign-ins and backups (from the activity record) next to sessions, commands and commits
 * (from the audit record of each session), newest first. A *data view*: it reads other modules' tables, owns none, and writes nothing.
 */
@Injectable()
export class TimelineService {
  constructor(private readonly db: DatabaseService) {}

  private static readonly SOURCE = `
    SELECT 'a' || a.id AS id, a.ts AS ts, a.kind AS kind, COALESCE(a.email, u.email, u.name) AS person, NULL AS kb, NULL AS session,
           a.method AS method, a.ip AS ip, a.detail AS detail, a.ok AS ok
      FROM activity_events a LEFT JOIN users u ON u.id = a.user_id
    UNION ALL
    SELECT 'e' || e.id, e.ts,
           CASE e.op WHEN 'create' THEN 'session-opened' WHEN 'exec' THEN 'command' WHEN 'close' THEN 'session-closed' WHEN 'reap' THEN 'session-closed'
                     WHEN 'commit' THEN 'commit' WHEN 'push' THEN 'commit' WHEN 'unmerged' THEN 'commit-side-branch' ELSE 'session-failed' END,
           COALESCE(u.email, u.name), k.slug, e.session_id, NULL, e.remote_ip,
           CASE e.op WHEN 'create' THEN json_extract(e.extra, '$.purpose') WHEN 'exec' THEN e.cmd
                     WHEN 'close' THEN COALESCE(json_extract(e.extra, '$.reason'), 'closed by the agent')
                     WHEN 'reap' THEN 'closed after being idle: ' || COALESCE(json_extract(e.extra, '$.reason'), '')
                     WHEN 'commit' THEN COALESCE(json_extract(e.extra, '$.result'), '') || ' ' || COALESCE(json_extract(e.extra, '$.commit'), '')
                     WHEN 'unmerged' THEN 'kept on ' || COALESCE(json_extract(e.extra, '$.branch'), '')
                     ELSE COALESCE(json_extract(e.extra, '$.error'), e.op) END,
           CASE WHEN e.op = 'fail' THEN 0 ELSE 1 END
      FROM audit_events e JOIN sessions s ON s.id = e.session_id JOIN users u ON u.id = s.user_id LEFT JOIN knowledge_bases k ON k.id = s.kb_id`;

  list(q: TimelineQuery): { items: TimelineEntry[]; total: number } {
    const where: string[] = []; const params: (string | number)[] = [];
    const kinds = q.group && GROUPS[q.group];
    if (kinds) { where.push(`kind IN (${kinds.map(() => "?").join(",")})`); params.push(...kinds); }
    if (q.person) { where.push("lower(person) LIKE ?"); params.push(`%${q.person.toLowerCase()}%`); }
    if (q.kb) { where.push("kb = ?"); params.push(q.kb); }
    if (q.from) { where.push("ts >= ?"); params.push(q.from); }
    if (q.to) { where.push("ts <= ?"); params.push(q.to); }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (this.db.conn.prepare(`SELECT COUNT(*) AS n FROM (${TimelineService.SOURCE}) ${w}`).get(...params) as { n: number }).n;
    const rows = this.db.conn.prepare(`SELECT * FROM (${TimelineService.SOURCE}) ${w} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`).all(...params, q.per_page, (q.page - 1) * q.per_page) as unknown as (Omit<TimelineEntry, "knowledge_base" | "ok"> & { kb: string | null; ok: number })[];
    return { total, items: rows.map(({ kb, ok, ...r }) => ({ ...r, detail: readable(r.kind, r.detail), knowledge_base: kb, ok: !!ok })) };
  }
}
