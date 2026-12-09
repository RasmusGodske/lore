import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { AdminGuard } from "../auth";
import { TimelineService } from "./timeline.service";
import { TimelinePageDto, TimelineQueryDto } from "./dto";

@ApiTags("activity")
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller("admin/activity")
export class TimelineController {
  constructor(private readonly timeline: TimelineService) {}

  @Get()
  @ApiOperation({ summary: "The activity log, newest first: sign-ins (refused ones too), sessions, every command in full, commits (and those kept on a side branch), backups. Filter by kind, person, knowledge base and date" })
  @ZodResponse({ status: 200, type: TimelinePageDto })
  list(@Query() q: TimelineQueryDto) {
    return this.timeline.list({ group: q.kind === "everything" ? undefined : q.kind, person: q.person, kb: q.kb, from: q.from, to: q.to, page: q.page, per_page: q.per_page });
  }
}
