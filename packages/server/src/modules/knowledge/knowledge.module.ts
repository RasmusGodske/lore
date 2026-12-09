import { Module } from "@nestjs/common";
import { GitModule } from "../git";
import { AccessService } from "./access.service";
import { ContentController } from "./content.controller";
import { KnowledgeBasesController } from "./knowledge-bases.controller";
import { KnowledgeBasesService } from "./knowledge-bases.service";

@Module({
  imports: [GitModule],
  providers: [KnowledgeBasesService, AccessService],
  controllers: [KnowledgeBasesController, ContentController],
  exports: [KnowledgeBasesService, AccessService],
})
export class KnowledgeModule {}
