import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import type { Request, Response } from "express";
import { z } from "zod";
import { AdminGuard, AppsService, CurrentPrincipal, TokensService, UsersService, WebSessionsService } from "../auth";
import type { Principal } from "../auth";
import { Public, RateLimiter, forbidden, ipBucket, tooMany, TransportError } from "../api";
import { SettingsService } from "../settings";
import { clientIp, readSessionCookie } from "../auth";
import { AccessService } from "../knowledge";
import { SigninService } from "../signin";
import { MethodsService } from "../signin";
import { AppDto, ConnectRequestDto, DecisionDto, RedirectDto } from "./dto";
import { PendingRequests, redirectWith, validRedirectUri } from "./pending-requests";

const cookieOf = (req: Request, name: string) => new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1];
const oauthError = (res: Response, status: number, error: string, description: string) =>
  res.status(status).set("Cache-Control", "no-store").json({ error, error_description: description });

/**
 * The MCP authorization flow (OAuth 2.1 with PKCE, dynamic client registration): how Claude and
 * other MCP clients connect as a person. lore is its own authorization server; the person signs
 * in with any method that is on and approves on the consent screen.
 */
@ApiTags("connecting-apps")
@Controller()
export class OauthController {
  constructor(
    private readonly apps: AppsService, private readonly pending: PendingRequests, private readonly signin: SigninService,
    private readonly web: WebSessionsService, private readonly access: AccessService, private readonly methods: MethodsService,
    private readonly tokens: TokensService, private readonly users: UsersService, private readonly limiter: RateLimiter, private readonly settings: SettingsService,
  ) {}

  /** A person's connected apps, and the tokens an earlier version issued to them, which keep working until disconnected. */
  private appsOf(userId: string): AppDto[] {
    const u = this.users.byId(userId);
    const legacy = u?.kind === "person" ? this.tokens.listForUser(userId).filter((t) => !t.revoked_at && !t.token_hash.includes(":")) : [];
    return [
      ...this.apps.grantsOf(userId).map((g) => ({ ...toDto(g), kind: "app" as const })),
      ...legacy.map((t) => ({ id: `token-${t.id}`, name: t.label, connected_at: t.created_at, last_used_at: t.last_used_at, kind: "token" as const })),
    ];
  }

  private disconnect(userId: string, id: string): boolean {
    if (id.startsWith("token-")) {
      const t = this.tokens.byId(id.slice(6));
      if (!t || t.user_id !== userId) throw new TransportError(102, "no such app", 404);
      return this.tokens.revoke(t.id);
    }
    const g = this.apps.grant(id);
    if (!g || g.user_id !== userId) throw new TransportError(102, "no such app", 404);
    return this.apps.disconnect(id);
  }

  @Public() @ApiExcludeEndpoint()
  @Get([".well-known/oauth-protected-resource", ".well-known/oauth-protected-resource/mcp"])
  protectedResource(@Req() req: Request) {
    const base = this.signin.baseUrl(req);
    return { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"], resource_name: "lore" };
  }

  @Public() @ApiExcludeEndpoint()
  @Get([".well-known/oauth-authorization-server", ".well-known/oauth-authorization-server/mcp"])
  metadata(@Req() req: Request) {
    const base = this.signin.baseUrl(req);
    return {
      issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`, revocation_endpoint: `${base}/oauth/revoke`,
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["lore"],
    };
  }

  @Public() @ApiExcludeEndpoint()
  @Post("oauth/register")
  @HttpCode(201)
  register(@Body() body: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    if (!this.settings.get<boolean>("oauth.registration_enabled")) return oauthError(res, 403, "access_denied", "this server does not let new apps register themselves");
    if (!this.limiter.hit(`oauth-register:${ipBucket(clientIp(req))}`, 10, 3_600_000)) return oauthError(res, 429, "temporarily_unavailable", "too many registrations from this address; try again later");
    const parsed = z.object({
      client_name: z.string().trim().min(1).max(100).default("An app"),
      redirect_uris: z.array(z.string().max(500)).min(1).max(10),
    }).safeParse(body);
    if (!parsed.success || !parsed.data.redirect_uris.every(validRedirectUri)) return oauthError(res, 400, "invalid_redirect_uri", "redirect_uris must be https, a loopback address, or an app's own scheme, without a fragment");
    if (this.apps.clientCount() >= 20_000) return oauthError(res, 429, "temporarily_unavailable", "too many registered apps");
    const c = this.apps.registerClient(parsed.data.client_name, parsed.data.redirect_uris);
    res.status(201).set("Cache-Control", "no-store").json({
      client_id: c.id, client_name: c.name, redirect_uris: c.redirect_uris, token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    });
  }

  @Public() @ApiExcludeEndpoint()
  @Get("oauth/authorize")
  authorize(@Query() q: Record<string, string | undefined>, @Req() req: Request, @Res() res: Response) {
    if (!this.limiter.hit(`oauth-authorize:${ipBucket(clientIp(req))}`, 60, 60_000)) return oauthError(res, 429, "temporarily_unavailable", "too many requests");
    const client = q.client_id ? this.apps.client(q.client_id) : undefined;
    // Until the client and its redirect address check out, nothing is redirected: an error page, not a bounce.
    if (!client || !q.redirect_uri || !client.redirect_uris.includes(q.redirect_uri)) return oauthError(res, 400, "invalid_request", "unknown client or redirect_uri");
    const back = (error: string, description: string) => res.redirect(302, redirectWith(q.redirect_uri!, { error, error_description: description, state: q.state ?? null }));
    if (q.response_type !== "code") return back("unsupported_response_type", "only response_type=code");
    if (!q.code_challenge || q.code_challenge_method !== "S256") return back("invalid_request", "PKCE with code_challenge_method=S256 is required");
    const cookie = readSessionCookie(req.headers.cookie, req.protocol === "https");
    const userId = cookie ? this.web.userIdFor(cookie) : undefined;
    if (!userId) return res.redirect(302, `/signin?${new URLSearchParams({ return: req.originalUrl })}`);
    const p = this.pending.add({ clientId: client.id, redirectUri: q.redirect_uri, challenge: q.code_challenge, state: q.state ?? null, userId });
    res.redirect(302, `/connect?${new URLSearchParams({ request: p.id })}`);
  }

  @ApiBearerAuth() @ApiTags("connecting-apps")
  @ApiOperation({ summary: "What the consent screen shows for a pending connection: the app, who it would act as, and what that person can reach" })
  @ZodResponse({ status: 200, type: ConnectRequestDto })
  @Get("oauth/requests/:id")
  request(@CurrentPrincipal() p: Principal, @Param("id") id: string) {
    const r = this.pending.get(id);
    if (!r || r.userId !== p.user.id) throw new TransportError(102, "this connection request has expired; start again from the app", 404);
    const client = this.apps.client(r.clientId)!;
    const methodId = this.web.lastMethod(p.user.id);
    return {
      app: client.name, registered_at: client.created_at, redirect_uri: r.redirectUri, verified: false, returns_to: new URL(r.redirectUri).host || new URL(r.redirectUri).protocol, person: p.user.email ?? p.user.name,
      signed_in_with: (methodId && this.methods.get(methodId)?.name) || null,
      access: this.access.reachable(p.user).filter((k) => k.grant && !k.archived_at).map((k) => ({ slug: k.slug, name: k.name, grant: k.grant! })),
    };
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: "Allow or cancel a pending connection; the answer says where to send the browser (back to the app, with a code or an error)" })
  @ZodResponse({ status: 200, type: RedirectDto })
  @Post("oauth/requests/:id/decision")
  decide(@CurrentPrincipal() p: Principal, @Param("id") id: string, @Body() body: DecisionDto) {
    if (p.user.kind !== "person" || p.via !== "web") throw forbidden("only a person signed in with a browser can connect an app");
    const r = this.pending.get(id);
    if (!r || r.userId !== p.user.id) throw new TransportError(102, "this connection request has expired; start again from the app", 404);
    this.pending.take(id);
    if (!body.allow) return { redirect_to: redirectWith(r.redirectUri, { error: "access_denied", state: r.state }) };
    const grant = this.apps.grantFor(p.user.id, r.clientId);
    return { redirect_to: redirectWith(r.redirectUri, { code: this.apps.issueCode(grant.id, r.redirectUri, r.challenge), state: r.state }) };
  }

  @Public() @ApiExcludeEndpoint()
  @Post("oauth/token")
  @HttpCode(200)
  token(@Body() b: Record<string, string | undefined>, @Req() req: Request, @Res() res: Response) {
    if (!this.limiter.hit(`oauth-token:${ipBucket(clientIp(req))}`, 60, 60_000)) return oauthError(res, 429, "slow_down", "too many requests; slow down");
    res.set("Cache-Control", "no-store").set("Pragma", "no-cache");
    const reply = (t: { access_token: string; refresh_token: string; expires_in: number }) => res.json({ ...t, token_type: "Bearer", scope: "lore" });
    if (b.grant_type === "authorization_code") {
      if (!b.code || !b.redirect_uri || !b.code_verifier) return oauthError(res, 400, "invalid_request", "code, redirect_uri and code_verifier are required");
      const r = this.apps.redeemCode(b.code, b.redirect_uri, b.code_verifier);
      if ("error" in r) return oauthError(res, 400, r.error, "the code is invalid, used, or expired");
      if (b.client_id && b.client_id !== r.grant.client_id) { this.apps.disconnect(r.grant.id); return oauthError(res, 400, "invalid_grant", "the code was issued to another client"); }
      return reply(this.apps.issueTokens(r.grant.id));
    }
    if (b.grant_type === "refresh_token") {
      if (!b.refresh_token) return oauthError(res, 400, "invalid_request", "refresh_token is required");
      const r = this.apps.refresh(b.refresh_token);
      if ("error" in r) return oauthError(res, 400, r.error, "the refresh token is invalid, used, or expired");
      if (b.client_id && b.client_id !== r.grant.client_id) return oauthError(res, 400, "invalid_grant", "the token belongs to another client");
      return reply(r.tokens);
    }
    return oauthError(res, 400, "unsupported_grant_type", "authorization_code or refresh_token");
  }

  @Public() @ApiExcludeEndpoint()
  @Post("oauth/revoke")
  @HttpCode(200)
  revoke(@Body() b: Record<string, string | undefined>, @Req() req: Request, @Res() res: Response) {
    if (!this.limiter.hit(`oauth-token:${ipBucket(clientIp(req))}`, 60, 60_000)) return oauthError(res, 429, "slow_down", "too many requests; slow down");
    if (b.token) this.apps.revokeToken(b.token);
    res.status(200).end();
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: "The caller's connected apps" })
  @ZodResponse({ status: 200, type: [AppDto] })
  @Get("me/apps")
  myApps(@CurrentPrincipal() p: Principal) { return this.appsOf(p.user.id); }

  @ApiBearerAuth()
  @ApiOperation({ summary: "Disconnect one of the caller's apps; it stops working at once" })
  @Delete("me/apps/:id")
  disconnectMine(@CurrentPrincipal() p: Principal, @Param("id") id: string) { return { disconnected: this.disconnect(p.user.id, id) }; }

  @ApiBearerAuth() @UseGuards(AdminGuard)
  @ApiOperation({ summary: "A person's connected apps (admin)" })
  @ZodResponse({ status: 200, type: [AppDto] })
  @Get("admin/users/:userId/apps")
  appsOfPerson(@Param("userId") userId: string) { return this.appsOf(userId); }

  @ApiBearerAuth() @UseGuards(AdminGuard)
  @ApiOperation({ summary: "Disconnect one of a person's apps (admin)" })
  @Delete("admin/users/:userId/apps/:id")
  disconnectTheirs(@Param("userId") userId: string, @Param("id") id: string) { return { disconnected: this.disconnect(userId, id) }; }
}

const toDto = (g: { id: string; client_name: string; created_at: string; last_used_at: string | null }) => ({ id: g.id, name: g.client_name, connected_at: g.created_at, last_used_at: g.last_used_at });
