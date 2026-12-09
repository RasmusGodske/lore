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
