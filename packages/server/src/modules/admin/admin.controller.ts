import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { AdminGuard } from "../auth";
import { SessionsService } from "../sessions";
import { ConfigService } from "../config";
import { StatusDto } from "./dto";

/** Everything an operator looks at and an agent never needs. All routes are admin-only. */
@ApiTags("admin")
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller("admin")
export class AdminController {
  private readonly startedAt = Date.now();

  constructor(private readonly sessions: SessionsService, private readonly config: ConfigService) {}

  @Get("status")
  @ApiOperation({ summary: "Server status: version, uptime, sandbox runtime, session counts" })
  @ZodResponse({ status: 200, type: StatusDto })
  status(): StatusDto {
    return {
      version: this.config.env.LORE_VERSION,
      uptime_s: Math.round((Date.now() - this.startedAt) / 1000),
      sandbox_runtime: this.config.env.LORE_SANDBOX_RUNTIME,
      sessions: this.sessions.counts(),
    };
  }
}
