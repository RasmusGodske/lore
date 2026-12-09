import { Body, Controller, Get, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { AdminGuard } from "../auth";
import { SettingsService } from "./settings.service";
import { SaveSettingsDto, SettingDto } from "./dto";

@ApiTags("settings")
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller("admin/settings")
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({ summary: "Every setting with its effective value, where it comes from, and whether an environment variable locks it. Secrets are never returned" })
  @ZodResponse({ status: 200, type: [SettingDto] })
  list() { return this.settings.all(); }

  @Put()
  @ApiOperation({ summary: "Save settings. A key set by an environment variable is refused; a secret is replaced, never read back" })
  @ZodResponse({ status: 200, type: [SettingDto] })
  save(@Body() body: SaveSettingsDto) { return this.settings.set(body.values); }
}
