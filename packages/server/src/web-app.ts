import type { NestExpressApplication } from "@nestjs/platform-express";
import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";

/** Pages of the web UI. Their paths are chosen not to collide with the API's, so a browser asking for one gets the app. */
const PAGE = /^\/(?:$|signin|setup|connect|k(?:\/|$)|my(?:\/|$)|manage(?:\/|$))/;

/**
 * Serves the built web UI (static files, and the app's index for its own pages) on the API's origin, so a
 * signed-in browser needs no cross-origin settings. Does nothing if the build is not there.
 */
export function serveWebApp(app: NestExpressApplication, dir: string): void {
  const index = path.join(dir, "index.html");
  if (!fs.existsSync(index)) return;
  const html = fs.readFileSync(index, "utf8");
  app.use("/assets", express.static(path.join(dir, "assets"), { immutable: true, maxAge: "1y", index: false }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" || !PAGE.test(req.path)) return next();
    // /setup/status and /setup/code are API; /setup itself is the page.
    if (/^\/setup\/./.test(req.path)) return next();
    res.setHeader("Cache-Control", "no-store");
    // The app loads only its own scripts and styles; nothing may frame it; a document's own HTML never runs (see the markdown renderer).
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.type("html").send(html);
  });
}

/** Which peers may tell us a client's address: `LORE_TRUST_PROXY` (an address list for Express), `none` for nobody; by default private addresses (a proxy on the same host or network). */
export function trustProxySetting(v: string | undefined): boolean | string {
  const t = v?.trim();
  if (!t) return "loopback, linklocal, uniquelocal";
  return ["none", "off", "false"].includes(t.toLowerCase()) ? false : t;
}
