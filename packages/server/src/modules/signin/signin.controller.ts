import { Body, Controller, Get, Param, Post, Query, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import type { Request, Response } from "express";
import { clientIp, readSessionCookie, sessionCookieName, WebSessionsService } from "../auth";
import { Public, RateLimiter, badRequest, forbidden, ipBucket } from "../api";
import { MethodsService } from "./methods.service";
import { SetupService } from "./setup.service";
import { SigninService, safeReturn } from "./signin.service";
import { PublicMethodDto, SetupCodeDto, SetupStatusDto } from "./dto";

const cookieOf = (req: Request, name: string) => new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1];

/** The public side of signing in: what methods are on, starting and finishing a sign-in, signing out, first-start setup. */
@ApiTags("signing-in")
@Public()
@Controller()
export class SigninController {
  constructor(
    private readonly methods: MethodsService, private readonly signin: SigninService,
    private readonly setup: SetupService, private readonly web: WebSessionsService, private readonly limiter: RateLimiter,
  ) {}

  @Get("auth/methods")
  @ApiOperation({ summary: "The sign-in methods that are turned on, for the sign-in page" })
  @ZodResponse({ status: 200, type: [PublicMethodDto] })
  list() { return this.methods.enabled().map((m) => ({ id: m.id, kind: m.kind, name: m.name })); }

  @Get("auth/start/:id")
  @ApiOperation({ summary: "Send the browser to the provider. With setup=1 and email=, this is the first administrator's sign-in" })
  async start(@Param("id") id: string, @Query("return") ret: string | undefined, @Query("setup") isSetup: string | undefined, @Query("email") email: string | undefined, @Req() req: Request, @Res() res: Response) {
    this.limiter.enforce(`signin:${ipBucket(clientIp(req))}`, 30, 60_000, "sign-in attempts");
    const method = this.methods.enabled().find((m) => m.id === id);
    if (!method) throw badRequest(`no sign-in method '${id}' is turned on`);
    let expectEmail: string | undefined;
    if (isSetup) {
      if (!this.setup.valid(cookieOf(req, "lore_setup"))) throw forbidden("enter the setup code first");
      expectEmail = (email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(expectEmail)) throw badRequest("give the first administrator's email address");
    }
    const { url, binding } = await this.signin.begin({ method, purpose: isSetup ? "setup" : "signin", baseUrl: this.signin.baseUrl(req), returnTo: safeReturn(ret), expectEmail });
    this.bind(req, res, binding);
    res.redirect(302, url);
  }

  /** The browser that starts a sign-in is the only one that may finish it. */
  private bind(req: Request, res: Response, binding: string) {
    const secure = this.signin.baseUrl(req).startsWith("https:");
    res.append("Set-Cookie", `lore_login=${binding}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600${secure ? "; Secure" : ""}`);
  }

  @Get("auth/callback")
  @ApiOperation({ summary: "Where the provider sends the browser back; signs the person in, or says why not" })
  async callback(@Query() q: { code?: string; state?: string; error?: string }, @Req() req: Request, @Res() res: Response) {
    this.limiter.enforce(`signin:${ipBucket(clientIp(req))}`, 30, 60_000, "sign-in attempts");
    const o = await this.signin.finish(q, clientIp(req), cookieOf(req, "lore_login"));
    res.append("Set-Cookie", "lore_login=; Max-Age=0; Path=/auth");
    const secure = this.signin.baseUrl(req).startsWith("https:");
    const setCookie = (cookie: string, expires: Date) =>
      res.append("Set-Cookie", `${sessionCookieName(secure)}=${cookie}; HttpOnly; SameSite=Lax; Path=/; Expires=${expires.toUTCString()}${secure ? "; Secure" : ""}`);
    const to = (path: string, params: Record<string, string> = {}) => res.redirect(302, path + (Object.keys(params).length ? "?" + new URLSearchParams(params) : ""));
    switch (o.kind) {
      case "signed-in": setCookie(o.cookie, o.expires); return to(o.returnTo);
      case "setup-done": this.setup.finished(); setCookie(o.cookie, o.expires); res.append("Set-Cookie", "lore_setup=; Max-Age=0; Path=/"); return to("/");
      case "tested": return to("/manage/settings", { test: "ok", method: o.methodId, email: o.email });
      case "refused": return to("/signin/refused", { email: o.email, method: o.method });
      case "setup-mismatch": return to("/setup", { error: "mismatch", email: o.email });
      case "failed": return to("/signin", { error: o.message });
    }
  }

  @Post("auth/logout")
  @ApiOperation({ summary: "Sign out of this browser" })
  logout(@Req() req: Request, @Res() res: Response) {
    const cookie = readSessionCookie(req.headers.cookie, req.protocol === "https");
    if (req.headers["x-lore-csrf"] !== "1") throw forbidden("requests that change something must carry the header X-Lore-Csrf: 1");
    if (cookie) this.web.end(cookie);
    res.append("Set-Cookie", "lore_session=; Max-Age=0; Path=/"); res.append("Set-Cookie", "__Host-lore_session=; Max-Age=0; Path=/; Secure");
    res.status(200).json({ signed_out: true });
  }

  @Get("setup/status")
  @ApiOperation({ summary: "Whether first-start setup is still open, and which methods can be used for it" })
  @ZodResponse({ status: 200, type: SetupStatusDto })
  status(@Req() req: Request) {
    const needed = this.setup.needed();
    let problem: string | null = null;
    try { this.signin.baseUrl(req); } catch (e) { problem = (e as { getResponse?: () => { error?: { message?: string } } }).getResponse?.().error?.message ?? "the server's public address is not set"; }
    return { needed, problem: needed ? problem : null, code_verified: needed && this.setup.valid(cookieOf(req, "lore_setup")), methods: needed ? this.methods.enabled().map((m) => ({ id: m.id, name: m.name, kind: m.kind })) : [] };
  }

  @Post("setup/code")
  @ApiOperation({ summary: "Enter the one-time setup code from the server's log" })
  code(@Body() body: SetupCodeDto, @Req() req: Request, @Res() res: Response) {
    const token = this.setup.verify(body.code, ipBucket(clientIp(req)));
    const secure = this.signin.baseUrl(req).startsWith("https:");
    res.append("Set-Cookie", `lore_setup=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1800${secure ? "; Secure" : ""}`);
    res.status(200).json({ ok: true });
  }
}
