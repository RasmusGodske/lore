import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Logger } from "@nestjs/common";
import { NestExpressApplication } from "@nestjs/platform-express";
import { SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { ConfigService } from "./modules/config";
import { buildOpenApiDocument } from "./modules/api";
import { serveWebApp, trustProxySetting } from "./web-app";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: true, rawBody: false });
  // The address of a client is the connecting peer, or what a proxy we trust says it saw: never a header from anyone. Private addresses by default (a proxy on the same host or network).
  app.set("trust proxy", trustProxySetting(process.env.LORE_TRUST_PROXY));
  app.disable("x-powered-by");
  app.use((_req: { protocol: string }, res: { setHeader(k: string, v: string): void }, next: () => void) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "same-origin"); res.setHeader("Cache-Control", "no-store"); if (_req.protocol === "https") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains"); next(); });
  app.enableShutdownHooks();

  serveWebApp(app, app.get(ConfigService).env.LORE_WEB_DIR);

  const doc = buildOpenApiDocument(app);
  SwaggerModule.setup("docs", app, doc, { jsonDocumentUrl: "/docs/openapi.json" });

  const config = app.get(ConfigService);
  await app.listen(config.env.LORE_PORT, "0.0.0.0");
  new Logger("bootstrap").log(`lore-server listening on ${config.env.LORE_PORT} (runtime ${config.env.LORE_SANDBOX_RUNTIME}, data ${config.dataDir})`);
}
bootstrap().catch((e) => { console.error(e); process.exit(1); });
