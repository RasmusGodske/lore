import { z } from "zod";
import { zodDto } from "../api";

export const GrantLevelSchema = z.enum(["read", "write"]);

export const KnowledgeBaseSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().describe("Markdown"),
  grant: GrantLevelSchema.nullable().describe("What the caller may do here; null for an admin without a grant"),
  archived: z.boolean(),
  created_at: z.string(),
});
export class KnowledgeBaseDto extends zodDto(KnowledgeBaseSchema) {}

export const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "lowercase letters, digits and '-', at most 40, starting with a letter or digit");

export class CreateKnowledgeBaseDto extends zodDto(z.object({
  name: z.string().min(1).max(100),
  slug: SlugSchema.optional().describe("Made from the name when omitted; fixed after creation"),
  description: z.string().max(5000).default(""),
})) {}

export class UpdateKnowledgeBaseDto extends zodDto(z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(5000).optional(),
})) {}

export class SetGrantDto extends zodDto(z.object({ level: GrantLevelSchema })) {}

export class GrantDto extends zodDto(z.object({
  user_id: z.string(), user: z.string(), level: GrantLevelSchema,
})) {}

export class DeleteKnowledgeBaseQueryDto extends zodDto(z.object({
  confirm: z.string().describe("The slug, typed exactly; only an archived knowledge base can be deleted"),
})) {}

export class ContentQueryDto extends zodDto(z.object({
  path: z.string().max(1000).optional().describe("A path inside the knowledge base, without a leading slash; empty is the root"),
  rev: z.string().regex(/^(main|[0-9a-f]{7,40})$/).optional().describe("main (the default) or a commit"),
})) {}

export class DiffQueryDto extends zodDto(z.object({
  path: z.string().min(1).max(1000), sha: z.string().regex(/^[0-9a-f]{7,40}$/),
})) {}

export class TreeEntryDto extends zodDto(z.object({
  name: z.string(), path: z.string(), type: z.enum(["dir", "file"]), size: z.number().nullable(),
  last_changed: z.string().nullable(), changed_by: z.string().nullable().describe("The email of the newest commit's author"),
})) {}

export class DocumentDto extends zodDto(z.object({
  path: z.string(), rev: z.string(), size: z.number(), binary: z.boolean(), too_large: z.boolean(),
  text: z.string().nullable().describe("The whole file; null if binary or too large"),
  front_matter: z.record(z.string(), z.unknown()).nullable().describe("The YAML front matter, or null when the file has none"),
  body: z.string().describe("The text after the front matter"),
})) {}

export class CommitDto extends zodDto(z.object({
  sha: z.string(), at: z.string(), by: z.string(), subject: z.string().describe("The session's purpose"),
  session: z.string().nullable().describe("The session this commit came from"),
})) {}

export class DiffDto extends zodDto(z.object({ sha: z.string(), path: z.string(), diff: z.string() })) {}
