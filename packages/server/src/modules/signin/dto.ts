import { z } from "zod";
import { zodDto } from "../api";

export const MethodKindSchema = z.enum(["google", "authentik", "entra", "oidc"]);

export class MethodDto extends zodDto(z.object({
  id: z.string(), kind: MethodKindSchema, name: z.string(), issuer: z.string(), client_id: z.string(),
  internal_address: z.string().nullable(),
  enabled: z.boolean(),
  trust_unverified_email: z.boolean(),
  from_env: z.boolean().describe("Set in the environment: usable here, not editable"),
  client_secret_set: z.boolean(), needs_reentry: z.boolean().describe("The saved client secret cannot be opened with this server's key"),
  last_success_at: z.string().nullable().describe("The last successful sign-in with this method; null shows as 'No sign-in yet'"),
  redirect_uri: z.string().describe("Paste this into the provider as the redirect address"),
})) {}

export class PublicMethodDto extends zodDto(z.object({ id: z.string(), kind: MethodKindSchema, name: z.string() })) {}

export class CreateMethodDto extends zodDto(z.object({
  kind: MethodKindSchema,
  name: z.string().min(1).max(60).describe("Shown on the button: \"Continue with <name>\""),
  issuer: z.string().url().optional().describe("The provider's issuer address; for Google it is filled in"),
  client_id: z.string().min(1).max(300),
  client_secret: z.string().min(1).max(1000),
  internal_address: z.string().url().optional().describe("Where this server reaches the provider, if that differs from the issuer address"),
  enabled: z.boolean().default(false),
  trust_unverified_email: z.boolean().default(false).describe("Accept an address this provider does not mark as verified. Leave off unless the provider is known to verify addresses without saying so"),
})) {}

export class UpdateMethodDto extends zodDto(z.object({
  name: z.string().min(1).max(60).optional(),
  issuer: z.string().url().optional(),
  client_id: z.string().min(1).max(300).optional(),
  client_secret: z.string().min(1).max(1000).optional().describe("Replaces the saved secret; the old one is never shown"),
  internal_address: z.string().url().nullable().optional(),
  enabled: z.boolean().optional(),
  trust_unverified_email: z.boolean().optional(),
})) {}

export class CheckMethodDto extends zodDto(z.object({
  issuer: z.string().url(), internal_address: z.string().url().optional(),
})) {}
export class CheckResultDto extends zodDto(z.object({ ok: z.boolean(), message: z.string() })) {}

export class SetupStatusDto extends zodDto(z.object({
  needed: z.boolean(), code_verified: z.boolean(),
  problem: z.string().nullable().describe("Why signing in cannot work yet (for example the public address is not set), in words for the person setting up"),
  methods: z.array(z.object({ id: z.string(), name: z.string(), kind: MethodKindSchema })).describe("Methods set in the environment; only these can be used to set up"),
})) {}
export class SetupCodeDto extends zodDto(z.object({ code: z.string().min(4).max(20) })) {}
