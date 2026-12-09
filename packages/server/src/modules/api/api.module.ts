import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { ZodSerializerInterceptor, ZodValidationPipe } from "nestjs-zod";
import { TransportExceptionFilter } from "./transport-exception.filter";
import { RequestLoggerMiddleware } from "./request-logger.middleware";
import { HealthController } from "./health.controller";
import { RateLimiter } from "./rate-limiter";

/** Wires the HTTP contract: validation, serialization, the error envelope, request logging. */
@Global()
@Module({
  controllers: [HealthController],
  exports: [RateLimiter],
  providers: [
    RateLimiter,
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
    { provide: APP_FILTER, useClass: TransportExceptionFilter },
  ],
})
export class ApiModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
