import { z } from "zod";
import { zodDto } from "../api";

export class TimelineQueryDto extends zodDto(z.object({
  kind: z.enum(["everything", "sign-ins", "sessions", "commits", "backups"]).default("everything"),
  person: z.string().optional().describe("Part of an email address"),
  kb: z.string().optional().describe("A knowledge base slug"),
  from: z.string().optional().describe("ISO time, inclusive"),
  to: z.string().optional().describe("ISO time, inclusive"),
  page: z.coerce.number().int().min(1).default(1),
  per_page: z.coerce.number().int().min(1).max(200).default(25),
})) {}

export class TimelineEntryDto extends zodDto(z.object({
  id: z.string(), ts: z.string(),
  kind: z.enum(["sign-in", "sign-in-refused", "setup", "session-opened", "command", "session-closed", "session-failed", "commit", "commit-side-branch", "backup", "backup-failed"]),
  person: z.string().nullable(), knowledge_base: z.string().nullable(), session: z.string().nullable(),
  method: z.string().nullable(), ip: z.string().nullable(), detail: z.string().nullable().describe("A command in full, a purpose, a reason, an error"), ok: z.boolean(),
})) {}

export class TimelinePageDto extends zodDto(z.object({ items: z.array(TimelineEntryDto.schema), total: z.number() })) {}
