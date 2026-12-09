import { Module } from "@nestjs/common";
import { McpController } from "./mcp.controller";
import { McpServerFactory } from "./mcp-server.factory";
import { SessionsModule } from "../sessions";
import { KnowledgeModule } from "../knowledge";

@Module({ imports: [SessionsModule, KnowledgeModule], providers: [McpServerFactory], controllers: [McpController] })
export class McpModule {}
