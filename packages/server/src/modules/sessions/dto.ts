import { z } from "zod";
import { zodDto } from "../api";

export const SessionStateSchema = z.enum(["created", "active", "closing", "closed", "expired", "failed"]);
export const SessionChangesSchema = z.enum(["open", "committed", "none", "unmerged", "fixed", "failed"]);

export const SessionSchema = z.object({
  id: z.string(),
  state: SessionStateSchema,
  knowledge_base: z.string().nullable().describe("Slug of the knowledge base; null for a session from before knowledge bases"),
  grant: z.enum(["read", "write"]).describe("What this session may do: a read-only session never commits"),
  changes: SessionChangesSchema.describe("open while the session runs; then committed, none (nothing changed), unmerged (kept on a side branch) or fixed"),
  unmerged_branch: z.string().nullable().describe("The side branch holding a commit that could not be merged; open a session on it to fix it"),
  commit: z.string().nullable(),
  branch: z.string(),
  user: z.string().describe("Name of the user who created the session"),
  user_id: z.string(),
  user_email: z.string().describe("Who the session belongs to: their email, or the name of a machine account"),
  token_label: z.string(),
  purpose: z.string().nullable(),
  read_only: z.boolean(),
  base_commit: z.string().nullable(),
  created_at: z.string(),
  last_activity_at: z.string(),
  closed_at: z.string().nullable(),
  close_reason: z.string().nullable(),
});
export class SessionDto extends zodDto(SessionSchema) {}

export class CreateSessionDto extends zodDto(z.object({
  knowledge_base: z.string().min(1).describe("The slug of the knowledge base to work in (see GET /knowledge-bases)"),
  purpose: z.string().max(500).optional().describe("What this session is for, one line; it becomes the commit message"),
  read_only: z.boolean().optional().describe("Never commit, even if the grant allows writing"),
  branch: z.string().regex(/^unmerged\/[a-z0-9]+$/).optional().describe("A side branch to fix: the workspace starts from it instead of main"),
})) {}

export class ListSessionsQueryDto extends zodDto(z.object({
  all: z.coerce.boolean().default(false).describe("Include closed, expired and failed sessions"),
  user: z.string().optional().describe("Only sessions created by this user id"),
})) {}

export const ExecOptionsSchema = z.object({
  cwd: z.string().optional().describe("Working directory relative to /workspace"),
  timeout_ms: z.number().int().min(1000).max(600_000).optional().describe("Default 60000"),
});
export class ExecDto extends zodDto(ExecOptionsSchema.extend({
  command: z.string().min(1).describe("Shell command, run with sh -c"),
})) {}

export const ExecResultSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  exit_code: z.number().int(),
  duration_ms: z.number().int(),
  stdin_bytes: z.number().int(),
  truncated: z.boolean().describe("Output exceeded the cap and was cut"),
});
export class ExecResultDto extends zodDto(ExecResultSchema) {}

export const AuditEventSchema = z.object({
  ts: z.string(),
  session: z.string(),
  op: z.enum(["create", "exec", "push", "commit", "unmerged", "close", "reap", "fail"]),
}).catchall(z.unknown());
export class AuditEventDto extends zodDto(AuditEventSchema) {}

export class SearchSessionsQueryDto extends zodDto(z.object({
  scope: z.enum(["mine", "all"]).default("mine").describe("all is for administrators"),
  state: z.enum(["open", "closed"]).optional(),
  kb: z.string().optional().describe("A knowledge base slug"),
  person: z.string().optional().describe("Part of an email address (administrators)"),
  changes: SessionChangesSchema.optional(),
  from: z.string().optional(), to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  per_page: z.coerce.number().int().min(1).max(100).default(25),
})) {}

export class SessionRowDto extends zodDto(SessionSchema) {}
export class SessionPageDto extends zodDto(z.object({ items: z.array(SessionRowDto.schema), total: z.number() })) {}

export class EventsQueryDto extends zodDto(z.object({ page: z.coerce.number().int().min(1).default(1), per_page: z.coerce.number().int().min(1).max(100).default(25) })) {}
export class SessionEventDto extends zodDto(z.object({
  id: z.number(), ts: z.string(), op: z.string(), cmd: z.string().nullable(), cwd: z.string().nullable(),
  exit_code: z.number().nullable(), duration_ms: z.number().nullable(), stdout_bytes: z.number().nullable(), stderr_bytes: z.number().nullable(),
  has_output: z.boolean(), truncated: z.boolean(), detail: z.record(z.string(), z.unknown()).nullable().describe("What the event recorded besides the command: a reason, a commit, a branch"),
})) {}
export class SessionEventsPageDto extends zodDto(z.object({ items: z.array(SessionEventDto.schema), total: z.number() })) {}
export class EventOutputDto extends zodDto(z.object({ stdout: z.string(), stderr: z.string(), truncated: z.boolean() })) {}
