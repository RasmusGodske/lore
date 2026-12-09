import { Injectable } from "@nestjs/common";
import { DatabaseService, now } from "../database";

export type ActivityKind = "sign-in" | "sign-in-refused" | "backup" | "backup-failed" | "setup";

export interface ActivityRow { id: number; ts: string; kind: ActivityKind; user_id: string | null; email: string | null; method: string | null; ip: string | null; ok: number; detail: string | null }

/** Events that belong to no session: sign-ins, refused attempts, backups. Sessions, commands and commits come from the audit log. */
@Injectable()
export class ActivityService {
  constructor(private readonly db: DatabaseService) {}

  record(e: { kind: ActivityKind; user_id?: string | null; email?: string | null; method?: string | null; ip?: string | null; ok?: boolean; detail?: string | null }): void {
    this.db.conn.prepare("INSERT INTO activity_events (ts, kind, user_id, email, method, ip, ok, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(now(), e.kind, e.user_id ?? null, e.email ?? null, e.method ?? null, e.ip ?? null, e.ok === false ? 0 : 1, e.detail ?? null);
  }

  /** The newest event of a kind, optionally for one method. */
  lastOk(kind: ActivityKind, method?: string): ActivityRow | undefined {
    return this.db.conn.prepare(`SELECT * FROM activity_events WHERE kind = ? AND ok = 1 ${method ? "AND method = ?" : ""} ORDER BY id DESC LIMIT 1`)
      .get(...(method ? [kind, method] : [kind])) as unknown as ActivityRow | undefined;
  }

  /** When and how a person last signed in. */
  lastSignIn(userId: string): { at: string; method: string | null } | undefined {
    const r = this.db.conn.prepare("SELECT ts, method FROM activity_events WHERE kind = 'sign-in' AND user_id = ? AND (detail IS NULL OR detail != 'test sign-in') ORDER BY id DESC LIMIT 1").get(userId) as { ts: string; method: string | null } | undefined;
    return r && { at: r.ts, method: r.method };
  }

  /** The newest event of a kind, successful or not. */
  last(kind: ActivityKind): ActivityRow | undefined {
    return this.db.conn.prepare("SELECT * FROM activity_events WHERE kind = ? ORDER BY id DESC LIMIT 1").get(kind) as unknown as ActivityRow | undefined;
  }

  /** Delete what is older than the retention. */
  purgeBefore(iso: string): number {
    return this.db.conn.prepare("DELETE FROM activity_events WHERE ts < ?").run(iso).changes as number;
  }
}
