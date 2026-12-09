import { Body, Controller, Delete, Get, Param, Patch, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import type { Request, Response } from "express";
import { AdminGuard, UsersService } from "../auth";
import { ActivityService } from "../activity";
import { badRequest } from "../api";
import { Method, MethodsService } from "./methods.service";
import { SigninService } from "./signin.service";
import { discover } from "../auth";
import { CheckMethodDto, CheckResultDto, CreateMethodDto, MethodDto, UpdateMethodDto } from "./dto";

@ApiTags("signing-in")
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller("admin/signin-methods")
export class MethodsController {
  constructor(private readonly methods: MethodsService, private readonly signin: SigninService, private readonly activity: ActivityService, private readonly users: UsersService) {}

  private dto(m: Method, base: string): MethodDto {
    return {
      id: m.id, kind: m.kind, name: m.name, issuer: m.issuer, client_id: m.client_id, internal_address: m.internal_address ?? null,
      enabled: m.enabled, trust_unverified_email: m.trust_unverified_email, from_env: m.from_env, client_secret_set: !!m.client_secret, needs_reentry: m.needs_reentry,
      last_success_at: this.activity.lastOk("sign-in", m.id)?.ts ?? null, redirect_uri: `${base}/auth/callback`,
    };
  }

  @Get()
  @ApiOperation({ summary: "Every sign-in method with whether it works: its last successful sign-in. Secrets are never returned" })
  @ZodResponse({ status: 200, type: [MethodDto] })
  list(@Req() req: Request) { const b = this.signin.baseUrl(req); return this.methods.all().map((m) => this.dto(m, b)); }

  @Post()
  @ApiOperation({ summary: "Add a sign-in method; saved on this server, off until turned on" })
  @ZodResponse({ status: 201, type: MethodDto })
  create(@Body() body: CreateMethodDto, @Req() req: Request) {
    if (body.kind !== "google" && !body.issuer) throw badRequest("give the provider's issuer address");
    return this.dto(this.methods.create({ ...body, issuer: body.issuer ?? "" }), this.signin.baseUrl(req));
  }

  @Patch(":id")
  @ZodResponse({ status: 200, type: MethodDto })
  update(@Param("id") id: string, @Body() body: UpdateMethodDto, @Req() req: Request) { return this.dto(this.methods.update(id, body), this.signin.baseUrl(req)); }

  @Delete(":id")
  remove(@Param("id") id: string) { this.methods.remove(id); return { removed: id }; }

  @Post("identities/:userId/reset")
  @ApiOperation({ summary: "Forget the provider ids remembered for a person, so their next sign-in is trusted afresh (use when they really moved to another account at the provider)" })
  resetIdentity(@Param("userId") userId: string) { this.users.forgetIdentities(userId); return { reset: userId }; }

  @Post("check")
  @ApiOperation({ summary: "Read a provider's discovery document: does it answer, and are its sign-in and key addresses there" })
  @ZodResponse({ status: 200, type: CheckResultDto })
  async check(@Body() body: CheckMethodDto) {
    try { await discover({ issuer: body.issuer, internal_address: body.internal_address }, true); return { ok: true, message: "The provider answered: lore found its sign-in and key addresses." }; }
    catch (e) { return { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  }

  @Get(":id/test")
  @ApiOperation({ summary: "Open a test sign-in with this method in the browser; nothing is saved and the person need not be on the list" })
  async test(@Param("id") id: string, @Req() req: Request, @Res() res: Response) {
    const m = this.methods.get(id);
    if (!m) throw badRequest(`no sign-in method '${id}'`);
    const { url, binding } = await this.signin.begin({ method: m, purpose: "test", baseUrl: this.signin.baseUrl(req), returnTo: "/manage/settings" });
    res.append("Set-Cookie", `lore_login=${binding}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600${this.signin.baseUrl(req).startsWith("https:") ? "; Secure" : ""}`);
    res.redirect(302, url);
  }
}
