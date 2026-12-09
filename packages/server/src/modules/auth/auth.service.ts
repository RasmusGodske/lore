import { Injectable } from "@nestjs/common";
import { TokensService, TokenRow } from "./tokens.service";
import { UsersService, UserRow } from "./users.service";
import { parseTrustedProxies } from "./trusted-proxies";
import { authError } from "../api";
import { ConfigService } from "../config";
import { WebSessionsService } from "./web-sessions.service";
import { AppsService } from "./apps.service";
import { GatewaysService, looksLikeJwt } from "./gateways.service";

/** How the caller proved who they are. An app (an MCP client connected by a person) never has administrator powers and reaches only the routes marked for it. */
export type Via = "token" | "web" | "app" | "gateway" | "proxy";
export interface Principal { user: UserRow; token: TokenRow; ip: string; via: Via }

/** What a request offers as proof of identity. */
export interface Credentials {
  bearer?: string;
  /** The trusted header's value(s), if the request carries that header at all. */
  identity?: string | string[];
  /** The address of the peer that opened the connection, not anything a header claims. */
  peer: string;
  /** The client address recorded in the audit log. */
  ip: string;
  /** The browser session cookie, if the request carries one. */
  cookie?: string;
}

@Injectable()
export class AuthService {
  /** Lowercase name of the trusted identity header, or null when that mode is off. */
  readonly trustedHeader: string | null;
  private readonly isTrustedProxy: (addr: string) => boolean;

  constructor(private readonly tokens: TokensService, private readonly users: UsersService, private readonly web: WebSessionsService, private readonly apps: AppsService, private readonly gateways: GatewaysService, config: ConfigService) {
    const { LORE_AUTH_TRUSTED_HEADER: header, LORE_AUTH_TRUSTED_PROXIES: proxies } = config.env;
    this.trustedHeader = header ? header.toLowerCase() : null;
    this.isTrustedProxy = header && proxies ? parseTrustedProxies(proxies) : () => false;
  }

  /**
   * From anywhere but a trusted proxy, the trusted header's presence is refused outright. From a
   * trusted proxy, a lore token beside it still decides (so an agent keeps its own token's
   * attribution through the proxy, and a revoked one stays refused); any other bearer value,
   * such as the proxy's own credential passed through, is ignored and the header decides.
   * Without the header, the bearer token decides.
   */
  async authenticate(c: Credentials): Promise<Principal> {
    if (this.trustedHeader && c.identity !== undefined) {
      if (!this.isTrustedProxy(c.peer)) throw authError(`the ${this.trustedHeader} header is only accepted from a trusted proxy, and this request came from ${c.peer || "an unknown address"}`);
      if (typeof c.identity !== "string") throw authError(`the ${this.trustedHeader} header was sent more than once`);
      if (c.identity.trim() && !TokensService.looksLikeToken(c.bearer)) return this.fromIdentity(c.identity, c.ip);
    }
    if (!c.bearer && c.cookie) return this.fromCookie(c.cookie, c.ip);
    return this.fromBearer(c.bearer, c.ip);
  }

  /** A caller's own token, passed on by a gateway: checked here, then the People list decides. */
  private async fromGateway(token: string, ip: string): Promise<Principal> {
    const v = await this.gateways.verify(token);
    if (!v.ok) throw authError("this token was not accepted");
    const user = this.users.byEmail(v.email);
    if (!user || user.kind !== "person") throw authError("this token was not accepted");
    if (user.disabled_at) throw authError("this account is disabled");
    // The address is the identity, so the provider's own id for the person is held to as it is at sign-in: an address that changed hands there is refused.
    if (!this.users.bindIdentity(user.id, v.gateway.issuer, v.subject)) throw authError("this token was not accepted");
    return { user, token: this.tokens.credential(user.id, v.gateway.name, `gateway-${v.gateway.id}`), ip, via: "gateway" };
  }

  /** A connected app, acting as the person who connected it: their current state decides, on every request. */
  private fromApp(bearer: string, ip: string): Principal {
    const grant = this.apps.byAccessToken(bearer);
    const user = grant && this.users.byId(grant.user_id);
    if (!grant || !user) throw authError("invalid, expired or disconnected app token");
    if (user.disabled_at) throw authError("this account is disabled");
    // An app acts as its person but never as an administrator: what it may do is what the MCP tools do, with the person's grants.
    return { user: { ...user, is_admin: 0 }, token: this.tokens.credential(user.id, grant.client_name, `app-${grant.id}`), ip, via: "app" };
  }

  /** A signed-in browser. Checked against the person's current state on every request. */
  private fromCookie(cookie: string, ip: string): Principal {
    const userId = this.web.userIdFor(cookie);
    const user = userId ? this.users.byId(userId) : undefined;
    if (!user) throw authError("not signed in");
    if (user.disabled_at) throw authError("this account is disabled");
    const token = this.tokens.credential(user.id, "web");
    if (token.revoked_at) throw authError("web sign-in for this account was revoked");
    return { user, token, ip, via: "web" };
  }

  private async fromBearer(bearer: string | undefined, ip: string): Promise<Principal> {
    if (!bearer) throw authError("missing bearer token");
    if (bearer.startsWith("lorea_")) return this.fromApp(bearer, ip);
    if (looksLikeJwt(bearer)) return this.fromGateway(bearer, ip);
    const token = this.tokens.findLive(bearer);
    if (!token) throw authError("invalid or revoked token");
    const user = this.users.byId(token.user_id);
    if (!user) throw authError("token has no user");
    if (user.disabled_at) throw authError("this account is disabled");
    this.tokens.touch(token.id);
    return { user, token, ip, via: "token" };
  }

  /** The person the proxy names, who must already be on the list, acting through their proxy credential. */
  private fromIdentity(identity: string, ip: string): Principal {
    const name = identity.trim().toLowerCase();
    if (!UsersService.validEmail(name)) throw authError(`the ${this.trustedHeader} header names '${name}', which is not an email address`);
    const user = this.users.byEmail(name);
    if (!user || user.kind !== "person") throw authError(`'${name}' is not on the list of people`);
    if (user.disabled_at) throw authError("this account is disabled");
    const token = this.tokens.proxyCredential(user.id);
    if (token.revoked_at) throw authError(`proxy sign-in for '${name}' was revoked`);
    this.tokens.touch(token.id);
    return { user, token, ip, via: "proxy" };
  }
}
