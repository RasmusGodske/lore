import { Injectable } from "@nestjs/common";
import { createRemoteJWKSet, decodeJwt, jwtVerify, type JWTVerifyGetKey } from "jose";
import { DatabaseService, now } from "../database";
import { badRequest } from "../api";
import { discover, reach } from "./discovery";
import { shortId } from "./ids";

export interface Gateway { id: string; name: string; issuer: string; audience: string; email_claim: string; internal_address: string | null; enabled: number; created_at: string; trust_unverified_email: number }

export type GatewayVerdict =
  | { ok: true; gateway: Gateway; email: string; subject: string }
  | { ok: false; reason: string };

/** The three dot-separated parts of a JWT, which no lore token or app token has. */
export const looksLikeJwt = (s: string | undefined): boolean => !!s && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(s);

/**
 * Gateways that pass on each caller's own token. lore checks the token itself: signature (against
 * the issuer's published keys, found through its discovery document), issuer, audience and expiry.
 * It then reads the person's email from the configured claim; the People list and the person's
 * grants decide the rest, as for any other way in. There is no shared gateway key.
 */
@Injectable()
export class GatewaysService {
  private readonly keys = new Map<string, JWTVerifyGetKey>();
  constructor(private readonly db: DatabaseService) {}

  list(): Gateway[] { return this.db.conn.prepare("SELECT * FROM gateways ORDER BY created_at").all() as unknown as Gateway[]; }
  get(id: string): Gateway | undefined { return this.db.conn.prepare("SELECT * FROM gateways WHERE id = ?").get(id) as unknown as Gateway | undefined; }

  create(i: { name: string; issuer: string; audience: string; email_claim?: string; internal_address?: string | null; enabled?: boolean; trust_unverified_email?: boolean }): Gateway {
    const id = shortId(8);
    this.db.conn.prepare("INSERT INTO gateways (id, name, issuer, audience, email_claim, internal_address, enabled, trust_unverified_email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, i.name, i.issuer.replace(/\/+$/, ""), i.audience, i.email_claim || "email", i.internal_address ?? null, i.enabled === false ? 0 : 1, i.trust_unverified_email ? 1 : 0, now());
    return this.get(id)!;
  }

  update(id: string, p: Partial<{ name: string; issuer: string; audience: string; email_claim: string; internal_address: string | null; enabled: boolean; trust_unverified_email: boolean }>): Gateway {
    const g = this.get(id);
    if (!g) throw badRequest(`no gateway '${id}'`);
    this.db.conn.prepare("UPDATE gateways SET name = ?, issuer = ?, audience = ?, email_claim = ?, internal_address = ?, enabled = ?, trust_unverified_email = ? WHERE id = ?").run(
      p.name ?? g.name, (p.issuer ?? g.issuer).replace(/\/+$/, ""), p.audience ?? g.audience, p.email_claim ?? g.email_claim,
      p.internal_address === undefined ? g.internal_address : p.internal_address, (p.enabled ?? !!g.enabled) ? 1 : 0, (p.trust_unverified_email ?? !!g.trust_unverified_email) ? 1 : 0, id);
    this.keys.delete(id);
    return this.get(id)!;
  }

  remove(id: string): void { this.db.conn.prepare("DELETE FROM gateways WHERE id = ?").run(id); this.keys.delete(id); }

  /** Does the issuer answer, and does it publish signing keys? */
  async check(issuer: string, internal?: string | null): Promise<{ ok: boolean; message: string }> {
    try {
      const doc = await discover({ issuer, internal_address: internal }, true);
      const res = await fetch(reach(doc.jwks_uri, { issuer, internal_address: internal }), { signal: AbortSignal.timeout(8000) });
      const jwks = (await res.json()) as { keys?: unknown[] };
      if (!res.ok || !jwks.keys?.length) return { ok: false, message: "The issuer answered, but publishes no signing keys." };
      return { ok: true, message: `The issuer answered and publishes ${jwks.keys.length} signing key(s).` };
    } catch (e) { return { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  }

  /** Verify a token a gateway passed on. Never throws: the verdict says why not, for the log, not for the caller. */
  async verify(token: string): Promise<GatewayVerdict> {
    let claims;
    try { claims = decodeJwt(token); } catch { return { ok: false, reason: "not a token" }; }
    const matching = this.list().filter((g) => g.enabled && g.issuer === String(claims.iss ?? "").replace(/\/+$/, ""));
    if (!matching.length) return { ok: false, reason: "the token's issuer is not one of this server's gateways" };
    let last = "no gateway accepted the token";
    // Two gateways may share an issuer and differ in audience: the token belongs to whichever one it verifies against.
    for (const gateway of matching) {
      try {
        const keys = await this.keysFor(gateway);
        const { payload } = await jwtVerify(token, keys, { issuer: [gateway.issuer, `${gateway.issuer}/`], audience: gateway.audience, clockTolerance: 30 });
        const email = payload[gateway.email_claim];
        if (typeof email !== "string" || !email.trim()) { last = `the token has no ${gateway.email_claim} claim`; continue; }
        // The address is the identity, so the provider must say it is verified (absent counts as not verified) unless the gateway is told to trust it.
        if (payload.email_verified !== true && !(gateway.trust_unverified_email && payload.email_verified === undefined)) { last = "the provider has not verified the address"; continue; }
        if (typeof payload.sub !== "string" || !payload.sub) { last = "the token has no sub claim"; continue; }
        return { ok: true, gateway, email: email.trim().toLowerCase(), subject: payload.sub };
      } catch (e) { last = e instanceof Error ? e.message : String(e); }
    }
    return { ok: false, reason: last };
  }

  private async keysFor(g: Gateway): Promise<JWTVerifyGetKey> {
    const hit = this.keys.get(g.id);
    if (hit) return hit;
    const doc = await discover({ issuer: g.issuer, internal_address: g.internal_address });
    const keys = createRemoteJWKSet(new URL(reach(doc.jwks_uri, { issuer: g.issuer, internal_address: g.internal_address })));
    this.keys.set(g.id, keys);
    return keys;
  }
}
