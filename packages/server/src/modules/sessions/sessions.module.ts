import { Module } from "@nestjs/common";
import { SessionsService } from "./sessions.service";
import { SessionsController } from "./sessions.controller";
import { SessionsRepository } from "./sessions.repository";
import { SessionAccessGuard } from "./session-access.guard";
import { ReaperService } from "./reaper.service";
import { DockerModule } from "../docker";
import { GitModule } from "../git";
import { KnowledgeModule } from "../knowledge";

@Module({
  imports: [DockerModule, GitModule, KnowledgeModule],
  providers: [SessionsService, SessionsRepository, SessionAccessGuard, ReaperService],
  controllers: [SessionsController],
  exports: [SessionsService],
})
export class SessionsModule {}
