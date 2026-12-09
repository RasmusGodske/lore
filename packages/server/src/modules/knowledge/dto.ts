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
