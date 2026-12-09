import { z } from "zod";
import { zodDto } from "../api";

export class AppDto extends zodDto(z.object({
  id: z.string(), name: z.string(), connected_at: z.string(), last_used_at: z.string().nullable(),
  kind: z.enum(["app", "token"]).describe("app: connected by signing in; token: issued by an earlier version of lore, still working until disconnected"),
})) {}

export class ConnectRequestDto extends zodDto(z.object({
  app: z.string().describe("The app's own name for itself: anyone can register any name, nobody checks it"),
  registered_at: z.string().describe("When the app registered itself"),
  redirect_uri: z.string().describe("The whole address the person goes back to, which is where the code is sent"),
  verified: z.boolean().describe("Always false: lore does not verify who an app is"),
  returns_to: z.string().describe("The host the person goes back to after deciding"),
  person: z.string(),
  signed_in_with: z.string().nullable(),
  access: z.array(z.object({ slug: z.string(), name: z.string(), grant: z.enum(["read", "write"]) })),
})) {}

export class DecisionDto extends zodDto(z.object({ allow: z.boolean() })) {}
export class RedirectDto extends zodDto(z.object({ redirect_to: z.string() })) {}
