// A small gateway for development. MODE=token passes the caller's Authorization header on
// unchanged; MODE=header drops it and names the caller in HEADER_NAME instead (the trusted
// header route: lore must list this container's address).
import http from "node:http";
const target = new URL(process.env.TARGET);
const mode = process.env.MODE ?? "token";
http.createServer((req, res) => {
  const headers = { ...req.headers, host: target.host };
  if (mode === "header") {
    delete headers.authorization;
    headers[(process.env.HEADER_NAME ?? "X-Forwarded-Email").toLowerCase()] = process.env.HEADER_EMAIL ?? "";
  }
  const up = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
}).listen(9000, () => console.log(`gateway ${mode} -> ${target.href}`));
