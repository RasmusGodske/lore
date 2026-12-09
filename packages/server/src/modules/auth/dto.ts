import { z } from "zod";
import { zodDto } from "../api";

export const UserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable().describe("A person's address; null for a machine account, or for a person migrated from an older version who still needs one"),
  kind: z.enum(["person", "machine"]),
  admin: z.boolean(),
  disabled: z.boolean(),
  needs_email: z.boolean().describe("A person without an address cannot sign in until an administrator adds one"),
  last_sign_in_at: z.string().nullable(),
  last_sign_in_method: z.string().nullable().describe("The id of the sign-in method seen last"),
  created_at: z.string(),
});
export class UserDto extends zodDto(UserSchema) {}

export class CreateUserDto extends zodDto(z.object({
  email: z.string().min(3).max(128).describe("The person's email address. They can sign in once they are on the list"),
  admin: z.boolean().default(false),
})) {}

export class CreateMachineDto extends zodDto(z.object({
  name: z.string().min(1).max(64).describe("Lowercase letters, digits, '.', '_', '-' or '+', e.g. report-bot"),
  label: z.string().min(1).max(64).default("token").describe("What the first token is called"),
})) {}

export class UpdateUserDto extends zodDto(z.object({
  admin: z.boolean().optional(),
  disabled: z.boolean().optional().describe("Disabling stops the person everywhere at once, apps included; their email stays in history"),
  email: z.string().optional().describe("Add or change a person's address"),
})) {}

export const TokenSchema = z.object({
  id: z.string(),
  label: z.string(),
  created_at: z.string(),
  last_used_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
});
export class TokenDto extends zodDto(TokenSchema) {}

export class CreateTokenDto extends zodDto(z.object({
  label: z.string().min(1).max(64).describe("What this token is for, e.g. claude-code-laptop"),
})) {}

export class CreatedTokenDto extends zodDto(TokenSchema.extend({
  token: z.string().describe("The plaintext token. Shown once."),
})) {}

export class RevokedDto extends zodDto(z.object({ revoked: z.boolean() })) {}

export class MeDto extends zodDto(z.object({
  user: z.string(),
  user_id: z.string(),
  email: z.string().nullable(),
  kind: z.enum(["person", "machine"]),
  admin: z.boolean(),
  token: z.string().describe("Label of the token in use"),
})) {}

export class GatewayDto extends zodDto(z.object({
  id: z.string(), name: z.string(), issuer: z.string(), audience: z.string(), email_claim: z.string(),
  internal_address: z.string().nullable(), enabled: z.boolean(), created_at: z.string(), trust_unverified_email: z.boolean(),
})) {}

export class CreateGatewayDto extends zodDto(z.object({
  name: z.string().min(1).max(60).describe("What this gateway is called, e.g. the company's MCP gateway"),
  issuer: z.string().url().describe("The address of the identity provider whose tokens the gateway passes on"),
  audience: z.string().min(1).max(300).describe("The audience (client id) those tokens are issued for"),
  email_claim: z.string().min(1).max(60).default("email").describe("Which token field holds the person's email"),
  internal_address: z.string().url().optional().describe("Where this server reaches the issuer, if that differs from the issuer address"),
  enabled: z.boolean().default(true),
  trust_unverified_email: z.boolean().default(false).describe("Accept a token whose email the provider does not mark as verified"),
})) {}

export class UpdateGatewayDto extends zodDto(z.object({
  name: z.string().min(1).max(60).optional(), issuer: z.string().url().optional(), audience: z.string().min(1).max(300).optional(),
  email_claim: z.string().min(1).max(60).optional(), internal_address: z.string().url().nullable().optional(), enabled: z.boolean().optional(), trust_unverified_email: z.boolean().optional(),
})) {}

export class CheckIssuerDto extends zodDto(z.object({ issuer: z.string().url(), internal_address: z.string().url().optional() })) {}
export class CheckIssuerResultDto extends zodDto(z.object({ ok: z.boolean(), message: z.string() })) {}

export class TrustedHeaderDto extends zodDto(z.object({
  enabled: z.boolean(), header: z.string().nullable(), proxies: z.array(z.string()).describe("The addresses allowed to set it"),
  env_names: z.array(z.string()).describe("The environment variables that control it; it cannot be changed in the UI"),
})) {}

export class MachineCreatedDto extends zodDto(z.object({
  user: UserSchema,
  token: TokenSchema.extend({ token: z.string().describe("The plaintext token. Shown once; lore keeps only a hash.") }),
})) {}
