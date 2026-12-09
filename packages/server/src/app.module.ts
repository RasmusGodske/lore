import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { ApiModule } from "./modules/api";
import { ConfigModule } from "./modules/config";
import { DatabaseModule } from "./modules/database";
import { AuthModule } from "./modules/auth";
import { AuditModule } from "./modules/audit";
import { ActivityModule } from "./modules/activity";
import { SettingsModule } from "./modules/settings";
import { SigninModule } from "./modules/signin";
import { TimelineModule } from "./modules/timeline";
import { BackupsModule } from "./modules/backups";
import { OauthModule } from "./modules/oauth";
import { KnowledgeModule } from "./modules/knowledge";
import { SessionsModule } from "./modules/sessions";
import { McpModule } from "./modules/mcp";
import { GuideModule } from "./modules/guide";
import { AdminModule } from "./modules/admin";

@Module({
  imports: [ConfigModule, DatabaseModule, SettingsModule, ActivityModule, AuthModule, AuditModule, ApiModule, KnowledgeModule, SigninModule, OauthModule, BackupsModule, TimelineModule, ScheduleModule.forRoot(), SessionsModule, McpModule, GuideModule, AdminModule],
})
export class AppModule {}
