import { Injectable } from "@nestjs/common";
import { ConfigService } from "../config";
import { DatabaseService, now } from "../database";
import { badRequest } from "../api";
import { byKey, envName, parseEnv, REGISTRY, SettingDef } from "./registry";
import { SecretBox } from "./secret-box";

export interface SettingView {
  key: string;
  section: string;
  type: string;
  description: string;
  /** The effective value; null for a secret, which is never returned. */
  value: unknown;
  source: "env" | "database" | "default" | "unset";
  /** A value from the environment wins and cannot be changed here. */
  locked: boolean;
  env_name: string;
  /** For a secret: whether one is saved. */
  secret_set: boolean;
  /** A saved secret that this server's key cannot open (a restore without the key). */
  needs_reentry: boolean;
  updated_at: string | null;
}

/**
 * Every setting, resolved: an environment variable wins and locks the value; otherwise what an
 * administrator saved; otherwise the default. Secrets are encrypted at rest and never returned.
 */
@Injectable()
export class SettingsService {
  private sealed?: SecretBox;

  constructor(private readonly db: DatabaseService, private readonly config: ConfigService) {}

  /** Opened on first use, so building the API description (which needs no secrets) touches no key file. */
  private get box(): SecretBox {
    return (this.sealed ??= new SecretBox(this.config.dataDir, process.env.LORE_SECRET_KEY || undefined));
  }

  /** For other modules' own secrets (a sign-in method's client secret): sealed with this server's key. */
  seal(plain: string): string { return this.box.seal(plain); }
  /** The plain text, or null when this server's key cannot open it. */
  open(sealed: string): string | null { return this.box.open(sealed); }

  private def(key: string): SettingDef {
    const d = byKey.get(key);
    if (!d) throw badRequest(`unknown setting '${key}'`);
    return d;
  }

  private row(key: string): { value: string; updated_at: string } | undefined {
    return this.db.conn.prepare("SELECT value, updated_at FROM settings WHERE key = ?").get(key) as { value: string; updated_at: string } | undefined;
  }

  private fromEnv(d: SettingDef): { present: boolean; value?: unknown } {
    const raw = process.env[envName(d.key)];
    if (raw === undefined || raw === "") return { present: false };
    return { present: true, value: parseEnv(d, raw) };
  }

  /** The effective value, secrets included; for the server's own use, never for a response. */
  get<T = unknown>(key: string): T | undefined {
    const d = this.def(key);
    const e = this.fromEnv(d);
    if (e.present) return e.value as T;
    const r = this.row(key);
    if (r) {
      if (d.type === "secret") return (this.box.open(r.value) ?? undefined) as T | undefined;
      return JSON.parse(r.value) as T;
    }
    return d.default as T | undefined;
  }

  view(key: string): SettingView {
    const d = this.def(key);
    const e = this.fromEnv(d);
    const r = this.row(key);
    const secret = d.type === "secret";
    const stored = r ? (secret ? this.box.open(r.value) : JSON.parse(r.value)) : undefined;
    const source = e.present ? "env" : r ? "database" : d.default !== undefined ? "default" : "unset";
    const effective = e.present ? e.value : r ? stored : d.default;
    return {
      key: d.key, section: d.section, type: d.type, description: d.description,
      value: secret ? null : effective ?? null,
      source, locked: e.present, env_name: envName(d.key),
      secret_set: secret && (e.present || (!!r && stored !== null)),
      needs_reentry: secret && !e.present && !!r && stored === null,
      updated_at: r?.updated_at ?? null,
    };
  }

  all(): SettingView[] { return REGISTRY.map((d) => this.view(d.key)); }

  /** Save values; null removes a saved value (back to the default). Refuses a locked key, naming its variable. All or nothing. */
  set(values: Record<string, unknown>): SettingView[] {
    const parsed: [SettingDef, unknown][] = [];
    for (const [key, v] of Object.entries(values)) {
      const d = this.def(key);
      if (this.fromEnv(d).present) throw badRequest(`'${key}' is set by the environment variable ${envName(key)} and cannot be changed here`);
      if (v === null) { parsed.push([d, null]); continue; }
      const r = d.schema.safeParse(v);
      if (!r.success) throw badRequest(`'${key}': ${r.error.issues[0]?.message ?? "invalid value"}`);
      parsed.push([d, r.data]);
    }
    const put = this.db.conn.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at");
    const del = this.db.conn.prepare("DELETE FROM settings WHERE key = ?");
    this.db.conn.exec("BEGIN");
    try {
      for (const [d, v] of parsed) {
        if (v === null) del.run(d.key);
        else put.run(d.key, d.type === "secret" ? this.box.seal(v as string) : JSON.stringify(v), now());
      }
      this.db.conn.exec("COMMIT");
    } catch (e) { this.db.conn.exec("ROLLBACK"); throw e; }
    return parsed.map(([d]) => this.view(d.key));
  }
}
