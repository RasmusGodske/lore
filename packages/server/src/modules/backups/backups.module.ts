import { Module } from "@nestjs/common";
import { KnowledgeModule } from "../knowledge";
import { BackupsController } from "./backups.controller";
import { BackupsService } from "./backups.service";

@Module({ imports: [KnowledgeModule], providers: [BackupsService], controllers: [BackupsController], exports: [BackupsService] })
export class BackupsModule {}
