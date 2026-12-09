import { Global, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuthService } from "./auth.service";
import { TokensService } from "./tokens.service";
import { UsersService } from "./users.service";
import { WebSessionsService } from "./web-sessions.service";
import { BearerAuthGuard } from "./bearer-auth.guard";
import { UsersController } from "./users.controller";
import { TokensController } from "./tokens.controller";

@Global()
@Module({
  providers: [AuthService, TokensService, UsersService, WebSessionsService, { provide: APP_GUARD, useClass: BearerAuthGuard }],
  controllers: [UsersController, TokensController],
  exports: [AuthService, TokensService, UsersService, WebSessionsService],
})
export class AuthModule {}
