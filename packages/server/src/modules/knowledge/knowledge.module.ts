import { Module } from "@nestjs/common";
import { GitModule } from "../git";
import { AccessService } from "./access.service";
import { KnowledgeBasesController } from "./knowledge-bases.controller";
import { KnowledgeBasesService } from "./knowledge-bases.service";

@Module({
  imports: [GitModule],
  providers: [KnowledgeBasesService, AccessService],
  controllers: [KnowledgeBasesController],
  exports: [KnowledgeBasesService, AccessService],
})
export class KnowledgeModule {}
