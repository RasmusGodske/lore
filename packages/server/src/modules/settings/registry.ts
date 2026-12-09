import { z } from "zod";

export type SettingType = "string" | "number" | "boolean" | "list" | "secret";
export interface SettingDef {
  key: string;
  section: "backups" | "sessions" | "activity" | "signing-in" | "server";
  type: SettingType;
  description: string;
  default?: string | number | boolean | string[];
  /** Zod schema of the stored value (a secret is a non-empty string). */
  schema: z.ZodType;
}

const str = (max = 500) => z.string().trim().max(max);

/** Every setting lore has, once. The environment name of a key is LORE_ + the key upper-cased, dots as underscores. */
export const REGISTRY: SettingDef[] = [
  { key: "server.public_url", section: "server", type: "string", description: "The address people and sign-in providers reach this server at, e.g. https://lore.example.com. Redirect addresses are made from it.", schema: z.string().url().max(300) },
  { key: "oauth.registration_enabled", section: "server", type: "boolean", default: true, description: "Let apps register themselves (dynamic client registration), which is how claude.ai and other MCP clients connect. Turn off to stop new apps from registering; connected apps keep working.", schema: z.boolean() },
  { key: "sessions.idle_minutes", section: "sessions", type: "number", default: 30, description: "A session idle this long is closed and its changes committed.", schema: z.number().int().min(1).max(1440) },
  { key: "activity.retention_days", section: "activity", type: "number", default: 365, description: "How long the activity log and the sessions are kept.", schema: z.number().int().min(1).max(3650) },
  { key: "signing_in.allowed_domains", section: "signing-in", type: "list", default: [], description: "Email domains allowed to sign in, as an extra check on top of the People list. Empty means no domain check.", schema: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).max(50) },
  { key: "backups.endpoint", section: "backups", type: "string", description: "S3 endpoint, e.g. https://s3.fr-par.scw.cloud. Leave empty for AWS.", schema: str().url().or(z.literal("")) },
  { key: "backups.region", section: "backups", type: "string", description: "S3 region.", schema: str(60) },
  { key: "backups.bucket", section: "backups", type: "string", description: "The bucket backups are written to.", schema: str(100) },
  { key: "backups.prefix", section: "backups", type: "string", default: "lore/", description: "Key prefix inside the bucket.", schema: str(200) },
  { key: "backups.access_key_id", section: "backups", type: "string", description: "S3 access key id.", schema: str(200) },
  { key: "backups.secret_access_key", section: "backups", type: "secret", description: "S3 secret access key. Saved, never shown again; replace it to change it.", schema: z.string().min(1).max(500) },
  { key: "backups.interval_hours", section: "backups", type: "number", default: 1, description: "How often a backup is taken.", schema: z.number().int().min(1).max(168) },
  { key: "backups.keep_days", section: "backups", type: "number", default: 90, description: "Keep backups for this many days; lore removes older ones (and sets the same retention on a bucket with object lock).", schema: z.number().int().min(1).max(3650) },
];

export const byKey = new Map(REGISTRY.map((d) => [d.key, d]));
export const envName = (key: string) => `LORE_${key.toUpperCase().replace(/\./g, "_")}`;

/** Parse an environment value into the setting's type, or throw with what is wrong. */
export function parseEnv(def: SettingDef, raw: string): unknown {
  let v: unknown = raw;
  if (def.type === "number") v = Number(raw);
  else if (def.type === "boolean") v = ["1", "true", "yes", "on"].includes(raw.toLowerCase());
  else if (def.type === "list") v = raw.split(/[,\s]+/).filter(Boolean);
  const r = def.schema.safeParse(v);
  if (!r.success) throw new Error(`${envName(def.key)}: ${r.error.issues[0]?.message ?? "invalid"}`);
  return r.data;
}
