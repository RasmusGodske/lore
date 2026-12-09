import { Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { AdminGuard } from "../auth";
import { BackupsService } from "./backups.service";
import { BackupItemDto, BackupRunDto, BackupStatusDto, TestConnectionDto } from "./dto";

@ApiTags("backups")
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller("admin/backups")
export class BackupsController {
  constructor(private readonly backups: BackupsService) {}

  @Get()
  @ApiOperation({ summary: "Whether backups work: the last backup, the last failure, and the bucket's object lock (read, never set)" })
  @ZodResponse({ status: 200, type: BackupStatusDto })
  status() { return this.backups.status(); }

  @Post("test")
  @ApiOperation({ summary: "Test connection: write, read and remove a small file in the bucket" })
  @ZodResponse({ status: 200, type: TestConnectionDto })
  test() { return this.backups.testConnection(); }

  @Post("run")
  @ApiOperation({ summary: "Take a backup now" })
  @ZodResponse({ status: 200, type: BackupRunDto })
  run() { return this.backups.runNow(); }

  @Get("list")
  @ApiOperation({ summary: "The backups in the bucket, newest first" })
  @ZodResponse({ status: 200, type: [BackupItemDto] })
  list() { return this.backups.list(); }
}
