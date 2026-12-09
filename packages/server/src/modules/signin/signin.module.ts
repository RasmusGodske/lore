import { Module } from "@nestjs/common";
import { MethodsController } from "./methods.controller";
import { MethodsService } from "./methods.service";
import { SetupService } from "./setup.service";
import { SigninController } from "./signin.controller";
import { SigninService } from "./signin.service";

@Module({
  providers: [MethodsService, SigninService, SetupService],
  controllers: [SigninController, MethodsController],
  exports: [SigninService, MethodsService],
})
export class SigninModule {}
