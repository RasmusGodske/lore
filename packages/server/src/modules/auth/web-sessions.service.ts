import { Injectable } from "@nestjs/common";
import { DatabaseService, now } from "../database";
import { hashSecret, newSecret } from "./ids";

const LIFETIME_MS = 7 * 24 * 3600_000;

/** Browser sign-ins: an opaque random cookie value, stored only as its hash, expiring after a week. */
@Injectable()
export class WebSessionsService {
  constructor(private readonly db: DatabaseService) {}

  start(userId: string, methodId: string | null, ip: string): { cookie: string; expires: Date } {
    const cookie = newSecret("lorew");
    const expires = new Date(Date.now() + LIFETIME_MS);
    this.db.conn.prepare("INSERT INTO web_sessions (id_hash, user_id, method_id, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(hashSecret(cookie), userId, methodId, ip, now(), expires.toISOString());
    return { cookie, expires };
  }

  /** The user a cookie belongs to, or undefined if it is unknown or expired. */
  userIdFor(cookie: string): string | undefined {
    const r = this.db.conn.prepare("SELECT user_id, expires_at FROM web_sessions WHERE id_hash = ?").get(hashSecret(cookie)) as { user_id: string; expires_at: string } | undefined;
    if (!r) return undefined;
    if (r.expires_at < now()) { this.end(cookie); return undefined; }
    return r.user_id;
  }

  end(cookie: string): void { this.db.conn.prepare("DELETE FROM web_sessions WHERE id_hash = ?").run(hashSecret(cookie)); }
  endAllFor(userId: string): void { this.db.conn.prepare("DELETE FROM web_sessions WHERE user_id = ?").run(userId); }
  /** The method last used by a person to sign in. */
  lastMethod(userId: string): string | null {
    const r = this.db.conn.prepare("SELECT method_id FROM web_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1").get(userId) as { method_id: string | null } | undefined;
    return r?.method_id ?? null;
  }
}
