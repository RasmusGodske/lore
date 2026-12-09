import { Injectable, Logger } from "@nestjs/common";
import { z } from "zod";
import { DatabaseService, now } from "../database";
import { SettingsService } from "../settings";
import { shortId } from "../auth";
import { badRequest } from "../api";
import type { ProviderConfig } from "../auth";

export type MethodKind = "google" | "authentik" | "entra" | "oidc";

export interface Method extends ProviderConfig {
  id: string;
  kind: MethodKind;
  name: string;
  enabled: boolean;
  /** Accept an address the provider does not mark as verified (only for a provider known to verify addresses without saying so). */
  trust_unverified_email: boolean;
  /** Set in the environment: shown, usable, not editable here. */
  from_env: boolean;
  last_success_at: string | null;
  needs_reentry: boolean;
}

interface Row { id: string; kind: MethodKind; name: string; issuer: string; client_id: string; client_secret: string; internal_address: string | null; enabled: number; last_success_at: string | null; trust_unverified_email: number }

const EnvMethod = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,30}$/), kind: z.enum(["google", "authentik", "entra", "oidc"]), name: z.string().min(1).max(60),
  issuer: z.string().url(), client_id: z.string().min(1), client_secret: z.string().min(1), internal_address: z.string().url().optional(), trust_unverified_email: z.boolean().optional(),
});

export const GOOGLE_ISSUER = "https://accounts.google.com";

/** The sign-in methods: those set in the environment (LORE_SIGNIN_METHODS, JSON) and those an administrator saved. */
@Injectable()
export class MethodsService {
  private readonly log = new Logger(MethodsService.name);
  constructor(private readonly db: DatabaseService, private readonly settings: SettingsService) {}

  private fromEnv(): Method[] {
    const raw = process.env.LORE_SIGNIN_METHODS;
    if (!raw) return [];
    try {
      return z.array(EnvMethod).parse(JSON.parse(raw)).map((m) => ({ ...m, internal_address: m.internal_address ?? null, enabled: true, trust_unverified_email: !!m.trust_unverified_email, from_env: true, last_success_at: null, needs_reentry: false }));
    } catch (e) {
      this.log.error(`LORE_SIGNIN_METHODS is not valid and is ignored: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  }

  private row(id: string): Row | undefined { return this.db.conn.prepare("SELECT * FROM auth_methods WHERE id = ?").get(id) as unknown as Row | undefined; }

  private toMethod(r: Row): Method {
    const secret = this.settings.open(r.client_secret);
    return { id: r.id, kind: r.kind, name: r.name, issuer: r.issuer, client_id: r.client_id, client_secret: secret ?? "", internal_address: r.internal_address, enabled: !!r.enabled, trust_unverified_email: !!r.trust_unverified_email, from_env: false, last_success_at: r.last_success_at, needs_reentry: secret === null };
  }

  all(): Method[] {
    const env = this.fromEnv();
    const saved = (this.db.conn.prepare("SELECT * FROM auth_methods ORDER BY created_at").all() as unknown as Row[]).filter((r) => !env.some((m) => m.id === r.id)).map((r) => this.toMethod(r));
    return [...env, ...saved];
  }
  enabled(): Method[] { return this.all().filter((m) => m.enabled && !m.needs_reentry); }
  get(id: string): Method | undefined { return this.all().find((m) => m.id === id); }

  create(i: { kind: MethodKind; name: string; issuer: string; client_id: string; client_secret: string; internal_address?: string | null; enabled: boolean; trust_unverified_email?: boolean }): Method {
    const issuer = i.kind === "google" ? GOOGLE_ISSUER : i.issuer;
    const id = this.freshId(i.kind);
    this.db.conn.prepare("INSERT INTO auth_methods (id, kind, name, issuer, client_id, client_secret, internal_address, enabled, trust_unverified_email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, i.kind, i.name, issuer, i.client_id, this.settings.seal(i.client_secret), i.internal_address ?? null, i.enabled ? 1 : 0, i.trust_unverified_email ? 1 : 0, now());
    return this.get(id)!;
  }

  update(id: string, patch: { name?: string; issuer?: string; client_id?: string; client_secret?: string; internal_address?: string | null; enabled?: boolean; trust_unverified_email?: boolean }): Method {
    const m = this.mustBeEditable(id);
    this.db.conn.prepare("UPDATE auth_methods SET name = ?, issuer = ?, client_id = ?, client_secret = ?, internal_address = ?, enabled = ?, trust_unverified_email = ? WHERE id = ?").run(
      patch.name ?? m.name, m.kind === "google" ? GOOGLE_ISSUER : patch.issuer ?? m.issuer, patch.client_id ?? m.client_id,
      patch.client_secret !== undefined ? this.settings.seal(patch.client_secret) : this.row(id)!.client_secret,
      patch.internal_address === undefined ? m.internal_address ?? null : patch.internal_address, (patch.enabled ?? m.enabled) ? 1 : 0, (patch.trust_unverified_email ?? m.trust_unverified_email) ? 1 : 0, id);
    return this.get(id)!;
  }

  /**
   * The address is the identity, and an address can change hands at a provider. The first sign-in of a person with a provider
   * remembers the provider's own id for them (`sub`); a later sign-in by the same address with another id is refused.
   */
  bindIdentity(userId: string, issuer: string, subject: string): boolean {
    const row = this.db.conn.prepare("SELECT subject FROM identities WHERE user_id = ? AND issuer = ?").get(userId, issuer) as { subject: string } | undefined;
    if (!row) { this.db.conn.prepare("INSERT INTO identities (user_id, issuer, subject, first_seen) VALUES (?, ?, ?, ?)").run(userId, issuer, subject, now()); return true; }
    return row.subject === subject;
  }

  /** An administrator who knowingly moves a person to another account at the provider clears what was remembered. */
  forgetIdentities(userId: string): void { this.db.conn.prepare("DELETE FROM identities WHERE user_id = ?").run(userId); }

  remove(id: string): void { this.mustBeEditable(id); this.db.conn.prepare("DELETE FROM auth_methods WHERE id = ?").run(id); }

  private mustBeEditable(id: string): Method {
    const m = this.get(id);
    if (!m) throw badRequest(`no sign-in method '${id}'`);
    if (m.from_env) throw badRequest(`'${m.name}' is set by the environment (LORE_SIGNIN_METHODS) and cannot be changed here`);
    return m;
  }

  private freshId(kind: string): string {
    let id = kind;
    while (this.row(id) || this.fromEnv().some((m) => m.id === id)) id = `${kind}-${shortId(3)}`;
    return id;
  }
}
