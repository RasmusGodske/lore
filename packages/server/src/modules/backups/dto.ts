import { z } from "zod";
import { zodDto } from "../api";

const Lock = z.union([
  z.object({ enabled: z.boolean(), mode: z.string().nullable(), days: z.number().nullable(), years: z.number().nullable(), warning: z.string().nullable() }),
  z.object({ error: z.string() }),
]).nullable();

export class BackupStatusDto extends zodDto(z.object({
  configured: z.boolean(),
  last_backup: z.object({ at: z.string(), key: z.string(), bytes: z.number() }).nullable(),
  last_failure: z.object({ at: z.string(), message: z.string() }).nullable(),
  lock: Lock.describe("What the bucket's object lock is, read from the bucket; lore never sets it"),
  interval_hours: z.number(), keep_days: z.number(),
})) {}

export class TestConnectionDto extends zodDto(z.object({ ok: z.boolean(), message: z.string(), lock: Lock })) {}
export class BackupRunDto extends zodDto(z.object({ key: z.string(), bytes: z.number() })) {}
export class BackupItemDto extends zodDto(z.object({ key: z.string(), bytes: z.number(), at: z.string() })) {}
