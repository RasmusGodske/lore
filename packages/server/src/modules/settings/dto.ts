import { z } from "zod";
import { zodDto } from "../api";

export class SettingDto extends zodDto(z.object({
  key: z.string(), section: z.string(), type: z.string(), description: z.string(),
  value: z.unknown().describe("The effective value; null for a secret"),
  source: z.enum(["env", "database", "default", "unset"]),
  locked: z.boolean().describe("Set by an environment variable, which wins; cannot be changed here"),
  env_name: z.string(),
  secret_set: z.boolean(), needs_reentry: z.boolean().describe("A saved secret this server's key cannot open"),
  updated_at: z.string().nullable(),
})) {}

export class SaveSettingsDto extends zodDto(z.object({
  values: z.record(z.string(), z.unknown()).describe("key -> new value; null removes a saved value"),
})) {}
