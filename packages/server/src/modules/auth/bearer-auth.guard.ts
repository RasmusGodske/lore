import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthService } from "./auth.service";
import { IS_PUBLIC, IS_APP_ALLOWED, RateLimiter, forbidden, tooMany } from "../api";
import { TransportError } from "../api";
import { clientIp, readSessionCookie } from "./decorators";

/** Global guard: every route needs a bearer token, or a trusted proxy's identity header, unless marked @Public(). */
@Injectable()
export class BearerAuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly reflector: Reflector, private readonly limiter: RateLimiter) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "");
    const header = this.auth.trustedHeader;
    const cookie = readSessionCookie(req.headers.cookie);
    const ip = clientIp(req);
    // Guessing a token, a cookie or a gateway's token: a client that keeps presenting bad credentials is slowed down, whoever it claims to be.
    if (!this.limiter.has(`bad-credentials:${ip}`, 30, 60_000)) throw tooMany("too many failed attempts to authenticate from this address; try again in a minute");
    try {
      req.principal = await this.auth.authenticate({
        cookie,
        bearer: m?.[1],
        identity: header ? req.headers[header] : undefined,
        peer: req.socket?.remoteAddress ?? "",
        ip,
      });
    } catch (e) {
      if (e instanceof TransportError && e.getStatus() === 401) this.limiter.hit(`bad-credentials:${ip}`, 30, 60_000);
      throw e;
    }
    if (req.principal.via === "app" && !this.reflector.getAllAndOverride<boolean>(IS_APP_ALLOWED, [ctx.getHandler(), ctx.getClass()])) {
      throw forbidden("an app connected as a person reaches only what its tools need (sessions, knowledge bases); this route is not one of them");
    }
    // A cookie rides along on requests a hostile page can make; a bearer token does not. Cookie-authenticated
    // requests that change anything must therefore prove they come from our own pages.
    if (!m && cookie && !["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-lore-csrf"] !== "1") {
      throw forbidden("requests that change something must carry the header X-Lore-Csrf: 1");
    }
    return true;
  }
}
