import { Module } from "@nestjs/common";
import { TimelineController } from "./timeline.controller";
import { TimelineService } from "./timeline.service";

@Module({ providers: [TimelineService], controllers: [TimelineController], exports: [TimelineService] })
export class TimelineModule {}
