import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { AdminGuard } from "./admin.guard";
import { Gateway, GatewaysService } from "./gateways.service";
import { TrustedHeaderDto, CheckIssuerDto, CheckIssuerResultDto, CreateGatewayDto, GatewayDto, UpdateGatewayDto } from "./dto";
import { badRequest } from "../api";

const toDto = (g: Gateway): GatewayDto => ({ id: g.id, name: g.name, issuer: g.issuer, audience: g.audience, email_claim: g.email_claim, internal_address: g.internal_address, enabled: !!g.enabled, created_at: g.created_at, trust_unverified_email: !!g.trust_unverified_email });

@ApiTags("gateways")
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller("admin/gateways")
export class GatewaysController {
  constructor(private readonly gateways: GatewaysService) {}

  @Get("trusted-header")
  @ApiOperation({ summary: "Whether the trusted identity header is on. It is for private networks, set only in the environment, and shown here read only" })
  @ZodResponse({ status: 200, type: TrustedHeaderDto })
  trustedHeader() {
    const h = process.env.LORE_AUTH_TRUSTED_HEADER || null;
    return { enabled: !!h, header: h, proxies: h ? (process.env.LORE_AUTH_TRUSTED_PROXIES ?? "").split(/[,\s]+/).filter(Boolean) : [], env_names: ["LORE_AUTH_TRUSTED_HEADER", "LORE_AUTH_TRUSTED_PROXIES"] };
  }

  @Get()
  @ApiOperation({ summary: "Gateways that pass on each caller's own token, which lore then checks itself" })
  @ZodResponse({ status: 200, type: [GatewayDto] })
  list() { return this.gateways.list().map(toDto); }

  @Post()
  @ZodResponse({ status: 201, type: GatewayDto })
  create(@Body() body: CreateGatewayDto) { return toDto(this.gateways.create(body)); }

  @Patch(":id")
  @ZodResponse({ status: 200, type: GatewayDto })
  update(@Param("id") id: string, @Body() body: UpdateGatewayDto) { return toDto(this.gateways.update(id, body)); }

  @Delete(":id")
  remove(@Param("id") id: string) {
    if (!this.gateways.get(id)) throw badRequest(`no gateway '${id}'`);
    this.gateways.remove(id);
    return { removed: id };
  }

  @Post("check")
  @ApiOperation({ summary: "Read the issuer's discovery document and signing keys" })
  @ZodResponse({ status: 200, type: CheckIssuerResultDto })
  check(@Body() body: CheckIssuerDto) { return this.gateways.check(body.issuer, body.internal_address); }
}
