import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { DatabaseService, now } from "../database";
import { hashSecret, newSecret, shortId } from "./ids";

export interface AppClient { id: string; name: string; redirect_uris: string[]; created_at: string }
export interface AppGrant { id: string; user_id: string; client_id: string; client_name: string; created_at: string; last_used_at: string | null; revoked_at: string | null }
export interface IssuedTokens { access_token: string; refresh_token: string; expires_in: number }

const ACCESS_MS = 3600_000;
const REFRESH_MS = 30 * 24 * 3600_000;
const CODE_MS = 5 * 60_000;

/**
 * Connected apps: the clients that registered, the grants a person gave them, and the codes and
 * tokens that follow. An app acts only as its person: every token resolves to the grant, the
 * grant to the person, and the person's current state is checked by the caller on every request.
 * Tokens are opaque and stored as hashes.
 */
@Injectable()
export class AppsService {
  constructor(private readonly db: DatabaseService) {}

  registerClient(name: string, redirectUris: string[]): AppClient {
    const c: AppClient = { id: shortId(16), name, redirect_uris: redirectUris, created_at: now() };
    this.db.conn.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)").run(c.id, c.name, JSON.stringify(c.redirect_uris), c.created_at);
    return c;
  }
  /** Apps that registered and were never approved by anyone are forgotten after a day: the registry is open to the internet. */
  purgeUnusedClients(): number {
    const cutoff = new Date(Date.now() - 24 * 3_600_000).toISOString();
    return this.db.conn.prepare("DELETE FROM oauth_clients WHERE created_at < ? AND id NOT IN (SELECT client_id FROM oauth_grants)").run(cutoff).changes as number;
  }
  clientCount(): number { return (this.db.conn.prepare("SELECT COUNT(*) AS n FROM oauth_clients").get() as { n: number }).n; }
  client(id: string): AppClient | undefined {
    const r = this.db.conn.prepare("SELECT * FROM oauth_clients WHERE id = ?").get(id) as { id: string; name: string; redirect_uris: string; created_at: string } | undefined;
    return r && { ...r, redirect_uris: JSON.parse(r.redirect_uris) as string[] };
  }

  /** The person's live grant to this client, or a new one. */
  grantFor(userId: string, clientId: string): AppGrant {
    const found = this.db.conn.prepare("SELECT g.*, c.name AS client_name FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id WHERE g.user_id = ? AND g.client_id = ? AND g.revoked_at IS NULL").get(userId, clientId) as unknown as AppGrant | undefined;
    if (found) return found;
    const id = shortId(10);
    this.db.conn.prepare("INSERT INTO oauth_grants (id, user_id, client_id, created_at) VALUES (?, ?, ?, ?)").run(id, userId, clientId, now());
    return this.grant(id)!;
  }
  grant(id: string): AppGrant | undefined {
    return this.db.conn.prepare("SELECT g.*, c.name AS client_name FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id WHERE g.id = ?").get(id) as unknown as AppGrant | undefined;
  }
  grantsOf(userId: string): AppGrant[] {
    return this.db.conn.prepare("SELECT g.*, c.name AS client_name FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id WHERE g.user_id = ? AND g.revoked_at IS NULL ORDER BY g.created_at").all(userId) as unknown as AppGrant[];
  }
  /** Disconnect: the app's tokens stop working at once. */
  disconnect(grantId: string): boolean {
    this.db.conn.prepare("DELETE FROM oauth_tokens WHERE grant_id = ?").run(grantId);
    return this.db.conn.prepare("UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now(), grantId).changes > 0;
  }

  issueCode(grantId: string, redirectUri: string, challenge: string): string {
    const code = newSecret("lorec");
    this.db.conn.prepare("INSERT INTO oauth_codes (hash, grant_id, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(hashSecret(code), grantId, redirectUri, challenge, new Date(Date.now() + CODE_MS).toISOString());
    return code;
  }

  /** Spend a code once, if it is live and the PKCE verifier and redirect address match. A code spent twice revokes what it produced. */
  redeemCode(code: string, redirectUri: string, verifier: string): { grant: AppGrant } | { error: string } {
    const row = this.db.conn.prepare("SELECT * FROM oauth_codes WHERE hash = ?").get(hashSecret(code)) as { grant_id: string; redirect_uri: string; challenge: string; expires_at: string; used_at: string | null } | undefined;
    if (!row) return { error: "invalid_grant" };
    if (row.used_at) { this.disconnect(row.grant_id); return { error: "invalid_grant" }; }
    this.db.conn.prepare("UPDATE oauth_codes SET used_at = ? WHERE hash = ?").run(now(), hashSecret(code));
    if (row.expires_at < now() || row.redirect_uri !== redirectUri) return { error: "invalid_grant" };
    if (createHash("sha256").update(verifier).digest("base64url") !== row.challenge) return { error: "invalid_grant" };
    const grant = this.grant(row.grant_id);
    if (!grant || grant.revoked_at) return { error: "invalid_grant" };
    return { grant };
  }

  issueTokens(grantId: string): IssuedTokens {
    const access = newSecret("lorea"); const refresh = newSecret("lorer");
    const put = this.db.conn.prepare("INSERT INTO oauth_tokens (hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)");
    put.run(hashSecret(access), grantId, "access", new Date(Date.now() + ACCESS_MS).toISOString());
    put.run(hashSecret(refresh), grantId, "refresh", new Date(Date.now() + REFRESH_MS).toISOString());
    this.db.conn.prepare("DELETE FROM oauth_tokens WHERE kind = 'access' AND expires_at < ?").run(now());
    return { access_token: access, refresh_token: refresh, expires_in: ACCESS_MS / 1000 };
  }

  /** Trade a refresh token for a new pair. Each is good once; presenting a spent one revokes the whole grant. */
  refresh(refreshToken: string): { grant: AppGrant; tokens: IssuedTokens } | { error: string } {
    const h = hashSecret(refreshToken);
    const row = this.db.conn.prepare("SELECT * FROM oauth_tokens WHERE hash = ? AND kind = 'refresh'").get(h) as { grant_id: string; expires_at: string; used_at: string | null } | undefined;
    if (!row) return { error: "invalid_grant" };
    // A spent token presented again means a copy was taken, so the connection is revoked; but a client that fans out and refreshes twice at
    // once is not a thief: within a few seconds of the first use the second gets a fresh pair too.
    if (row.used_at && Date.now() - Date.parse(row.used_at) > 10_000) { this.disconnect(row.grant_id); return { error: "invalid_grant" }; }
    const grant = this.grant(row.grant_id);
    if (!grant || grant.revoked_at || row.expires_at < now()) return { error: "invalid_grant" };
    if (!row.used_at) this.db.conn.prepare("UPDATE oauth_tokens SET used_at = ? WHERE hash = ?").run(now(), h);
    return { grant, tokens: this.issueTokens(grant.id) };
  }

  /** The grant an access token belongs to, if the token is live. */
  byAccessToken(token: string): AppGrant | undefined {
    const row = this.db.conn.prepare("SELECT grant_id, expires_at FROM oauth_tokens WHERE hash = ? AND kind = 'access'").get(hashSecret(token)) as { grant_id: string; expires_at: string } | undefined;
    if (!row || row.expires_at < now()) return undefined;
    const g = this.grant(row.grant_id);
    if (!g || g.revoked_at) return undefined;
    this.db.conn.prepare("UPDATE oauth_grants SET last_used_at = ? WHERE id = ?").run(now(), g.id);
    return g;
  }

  /** RFC 7009: revoke by token; answers the same whether or not it was known. */
  revokeToken(token: string): void {
    const row = this.db.conn.prepare("SELECT grant_id FROM oauth_tokens WHERE hash = ?").get(hashSecret(token)) as { grant_id: string } | undefined;
    if (row) this.disconnect(row.grant_id);
  }
}
