import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { Principal } from "./auth.service";

/** The authenticated user and token, set by BearerAuthGuard. */
export const CurrentPrincipal = createParamDecorator((_data: unknown, ctx: ExecutionContext): Principal => {
  return ctx.switchToHttp().getRequest().principal;
});

/**
 * The client's address as the server's own network settings see it: the connecting peer, or, when that peer is a proxy we are told to
 * trust (`LORE_TRUST_PROXY`, by default private addresses), the address that proxy saw. Never a header taken at its word.
 */
/** The session cookie's name: with the `__Host-` prefix (which the browser holds to Secure, Path=/ and no Domain) whenever the server is reached over https. */
export const sessionCookieName = (secure: boolean) => (secure ? "__Host-lore_session" : "lore_session");
/** Over https only the `__Host-` cookie counts: a sibling subdomain can set a plain one, but never one with that prefix. */
export const readSessionCookie = (header: string | undefined, secure = false) => new RegExp(`(?:^|;\\s*)${secure ? "__Host-lore_session" : "lore_session"}=([^;]+)`).exec(header ?? "")?.[1];

export const clientIp = (req: { ip?: string }): string => req.ip ?? "";
