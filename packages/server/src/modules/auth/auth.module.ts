import { Global, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuthService } from "./auth.service";
import { TokensService } from "./tokens.service";
import { UsersService } from "./users.service";
import { WebSessionsService } from "./web-sessions.service";
import { AppsService } from "./apps.service";
import { GatewaysService } from "./gateways.service";
import { GatewaysController } from "./gateways.controller";
import { BearerAuthGuard } from "./bearer-auth.guard";
import { UsersController } from "./users.controller";
import { TokensController } from "./tokens.controller";

@Global()
@Module({
  providers: [AuthService, TokensService, UsersService, WebSessionsService, AppsService, GatewaysService, { provide: APP_GUARD, useClass: BearerAuthGuard }],
  controllers: [UsersController, TokensController, GatewaysController],
  exports: [AuthService, TokensService, UsersService, WebSessionsService, AppsService, GatewaysService],
})
export class AuthModule {}
