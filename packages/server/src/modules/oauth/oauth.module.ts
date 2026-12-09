import { Module } from "@nestjs/common";
import { KnowledgeModule } from "../knowledge";
import { SigninModule } from "../signin";
import { OauthController } from "./oauth.controller";
import { PendingRequests } from "./pending-requests";

@Module({ imports: [KnowledgeModule, SigninModule], providers: [PendingRequests], controllers: [OauthController] })
export class OauthModule {}
