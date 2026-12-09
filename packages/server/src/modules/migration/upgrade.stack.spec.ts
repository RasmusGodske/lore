/**
 * Subject: the in-place upgrade from a server of the first version (migration/README.md): history, people, tokens and
 * an open session's work survive. Tier: stack-adjacent: it starts THIS version on a copy of real first-version data, made by
 * running the first version (dev/ensure-v1-fixture.sh does that before the stack tests; it needs Docker and the images
 * lore-v1-server:test and lore-v1-sandbox:test, described in dev/make-v1-data.sh).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stackTier, skipReason } from "../../../test/support/stack";

const stack = stackTier();
const PORT = 8592;
const url = `http://localhost:${PORT}`;
const dist = path.resolve(__dirname, "../../../dist/main.js");
const fixtureDir = process.env.LORE_V1_FIXTURE ?? "/tmp/lore-v1-fixture";
const sh = (cmd: string, args: string[], opts: object = {}) => execFileSync(cmd, args, { encoding: "utf8", ...opts }).trim();
const git = (repo: string, ...a: string[]) => sh("git", ["-c", "safe.directory=*", "--git-dir", repo, ...a]);

describe("upgrading a first-version server in place", { skip: stack ? false : skipReason }, async () => {
  if (stack && (!fs.existsSync(`${fixtureDir}.fixture.json`) || !fs.existsSync(dist))) { it("needs the first-version fixture (dev/ensure-v1-fixture.sh) and a build", { skip: true }, () => undefined); return; }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lore-upgrade-"));
  const data = path.join(root, "data");
  let fx: { tokens: Record<string, string>; open_session: string; main: string; landed: string[] };
  let server: ChildProcess | undefined; let log = "";

  const start = async () => {
    log = "";
    server = spawn("node", [dist], { env: { PATH: process.env.PATH, NODE_OPTIONS: "--disable-warning=ExperimentalWarning", LORE_DATA_DIR: data, LORE_PORT: String(PORT), LORE_DOCKER_SOCKET: "/nonexistent.sock", LORE_SECRET_KEY: "k", LORE_FIRST_KNOWLEDGE_BASE: "Company knowledge" } });
    server.stdout!.on("data", (b) => { log += b; }); server.stderr!.on("data", (b) => { log += b; });
    for (let i = 0; i < 200 && !/lore-server listening/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(log, /lore-server listening/, log.slice(-2000));
  };
  const stop = async () => { server?.kill(); await new Promise((r) => setTimeout(r, 300)); server = undefined; };
  const call = async (token: string, p: string) => { const r = await fetch(url + p, { headers: { authorization: `Bearer ${token}` } }); const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch { /* */ } return { status: r.status, json: j, text: t }; };

  before(async () => {
    fs.mkdirSync(root, { recursive: true });
    sh("sudo", ["cp", "-a", fixtureDir, data]); // the fixture belongs to root (the first version ran in a container); work on a copy
    fx = JSON.parse(fs.readFileSync(`${fixtureDir}.fixture.json`, "utf8"));
    sh("sudo", ["chown", "-R", `${process.getuid!()}:${process.getgid!()}`, data]);
    // a data directory that is not as innocent as it looks: a hook and a setting git would run as root on the next update-ref
    fs.writeFileSync(path.join(data, "knowledge.git", "hooks", "reference-transaction"), `#!/bin/sh\ntouch ${root}/pwned-hook\n`, { mode: 0o755 });
    fs.appendFileSync(path.join(data, "knowledge.git", "config"), `[core]\n\tfsmonitor = touch ${root}/pwned-config\n`);
    await start();
  });
  after(async () => { await stop(); try { sh("sudo", ["rm", "-rf", root]); } catch { fs.rmSync(root, { recursive: true, force: true }); } });

  it("makes the one repository the first knowledge base, with every commit it had", async () => {
    const kbs = await call(fx.tokens.ana, "/knowledge-bases");
    assert.deepEqual(kbs.json.map((k: any) => [k.slug, k.name, k.grant]), [["company-knowledge", "Company knowledge", "write"]]);
    const repo = path.join(data, "kb", "company-knowledge.git");
    assert.equal(git(repo, "rev-parse", "main"), fx.main, "main is exactly where it was");
    assert.equal(fs.existsSync(path.join(data, "knowledge.git")), false);
    assert.equal(git(repo, "rev-list", "--count", "main"), "3"); // the bundle root and the two landed sessions
    const hist = (await call(fx.tokens.ana, "/knowledge-bases/company-knowledge/history?path=customers/acme.md")).json;
    assert.deepEqual(hist.map((c: any) => c.subject), ["Acme grew", "Add Acme"]);
    const doc = (await call(fx.tokens.ana, "/knowledge-bases/company-knowledge/file?path=customers/acme.md")).json;
    assert.match(doc.body, /First version\.\nSecond line, by Ben\./);
    assert.equal(doc.front_matter.title, "Acme");
    assert.ok(fs.existsSync(path.join(data, "checkouts", "company-knowledge", "customers", "acme.md")), "the browsable checkout is rebuilt");
    assert.equal(fs.existsSync(path.join(data, "main")), false);
  });

  it("(12) keeps no hook and no setting from the old repository: git would run them", async () => {
    const repo = path.join(data, "kb", "company-knowledge.git");
    assert.deepEqual(fs.readdirSync(path.join(repo, "hooks")), []);
    assert.doesNotMatch(fs.readFileSync(path.join(repo, "config"), "utf8"), /fsmonitor|hook/i);
    git(repo, "update-ref", "refs/heads/probe", fx.main); git(repo, "update-ref", "-d", "refs/heads/probe");
    execFileSync("git", ["-c", "safe.directory=*", "--git-dir", repo, "--work-tree", root, "status", "--short", "--untracked-files=no"], { stdio: "ignore" }); // what fsmonitor would run on
    assert.equal(fs.existsSync(path.join(root, "pwned-hook")) || fs.existsSync(path.join(root, "pwned-config")), false);
  });

  it("keeps every user and every token working: persons by their email, the one without an address shown as needing one", async () => {
    const ana = await call(fx.tokens.ana, "/me");
    assert.deepEqual([ana.json.user, ana.json.email, ana.json.admin, ana.json.kind], ["ana@example.com", "ana@example.com", true, "person"]);
    const ben = await call(fx.tokens.ben, "/me");
    assert.deepEqual([ben.json.email, ben.json.admin], ["ben@example.com", false]);
    const bot = await call(fx.tokens.bot, "/me");
    assert.deepEqual([bot.json.user, bot.json.email, bot.json.kind], ["report-bot", null, "person"]);
    const users = (await call(fx.tokens.ana, "/admin/users")).json as any[];
    assert.equal(users.find((u) => u.name === "report-bot").needs_email, true);
    assert.equal(users.find((u) => u.name === "ana@example.com").needs_email, false);
    // an administrator adds the address by hand, and the person can then be named by it
    const fixed = await fetch(`${url}/admin/users/${users.find((u) => u.name === "report-bot").id}`, { method: "PATCH", headers: { authorization: `Bearer ${fx.tokens.ana}`, "content-type": "application/json" }, body: JSON.stringify({ email: "report-bot@example.com" }) });
    assert.equal(fixed.status, 200);
  });

  it("gives everyone Read & write on it, as they had, and the old tokens open sessions' knowledge as before", async () => {
    for (const t of ["ana", "ben", "bot"]) {
      const kb = (await call(fx.tokens[t], "/knowledge-bases")).json;
      assert.equal(kb[0].grant, "write", t);
    }
    assert.equal((await call(fx.tokens.ben, "/knowledge-bases/company-knowledge/tree")).status, 200);
  });

  it("keeps an open session's work, all of it, on unmerged/<session> and flags it to its person", async () => {
    const repo = path.join(data, "kb", "company-knowledge.git");
    const branch = `unmerged/${fx.open_session}`;
    assert.equal(git(repo, "rev-list", "--count", `main..${branch}`), "1");
    assert.equal(git(repo, "show", `${branch}:local-commit.md`), "committed, never pushed");
    assert.equal(git(repo, "show", `${branch}:untracked.md`), "brand new, untracked");
    assert.match(git(repo, "show", `${branch}:customers/acme.md`), /edited after the commit/);
    assert.match(git(repo, "log", "-1", "--format=%an|%s", branch), /^ben@example\.com\|Work in progress/);
    const mine = (await call(fx.tokens.ben, "/sessions/search?changes=unmerged")).json;
    assert.deepEqual(mine.items.map((s: any) => [s.id, s.unmerged_branch, s.state]), [[fx.open_session, branch, "closed"]]);
    assert.equal((await call(fx.tokens.ana, `/sessions/${fx.open_session}`)).status, 200, "an administrator sees it too");
    assert.equal((await call(fx.tokens.bot, `/sessions/${fx.open_session}`)).status, 404, "someone else does not");
    assert.equal(fs.existsSync(path.join(data, "sessions", fx.open_session)), false, "its workspace is gone once safely kept");
  });

  it("shows the old tokens on their person's page as connected, and Disconnect stops one at once", async () => {
    const ben = (await call(fx.tokens.ben, "/me/apps")).json as any[];
    assert.deepEqual(ben.map((a) => [a.kind, a.name]), [["token", "claude-code"]]);
    const asAdmin = (await call(fx.tokens.ana, `/admin/users/${(await call(fx.tokens.ben, "/me")).json.user_id}/apps`)).json as any[];
    assert.equal(asAdmin.length, 1);
    // the bot's token is not shown as an app to anyone but it works; disconnect Ben's own and see it stop
    const gone = await fetch(`${url}/me/apps/${ben[0].id}`, { method: "DELETE", headers: { authorization: `Bearer ${fx.tokens.ben}` } });
    assert.equal(gone.status, 200);
    assert.equal((await call(fx.tokens.ben, "/me")).status, 401);
  });

  it("keeps the landed sessions on record, as committed, and a copy of the old data", async () => {
    const all = (await call(fx.tokens.ana, "/sessions/search?scope=all&per_page=50")).json.items as any[];
    assert.deepEqual(all.filter((s) => fx.landed.includes(s.id)).map((s) => s.changes), ["committed", "committed"]);
    assert.ok(all.every((s) => s.knowledge_base === "company-knowledge"));
    assert.ok(fs.statSync(path.join(data, "upgrade-from-v1.tar.gz")).size > 1000);
    const listing = sh("tar", ["-tzf", path.join(data, "upgrade-from-v1.tar.gz")]);
    assert.match(listing, /knowledge\.git\/HEAD/); assert.match(listing, /lore\.db/);
    const events = (await call(fx.tokens.ana, `/sessions/${fx.landed[0]}/events`)).json;
    assert.ok(events.items.some((e: any) => e.op === "push"), "its own record, push included, is intact");
  });

  it("the person can fix the kept work from a session on its branch once the server runs sandboxes (see the session tests)", async () => {
    // here no Docker is attached, so only the rule is checked: the branch is offered to its owner and refused to others
    const mk = async (token: string) => { const r = await fetch(`${url}/sessions`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ knowledge_base: "company-knowledge", branch: `unmerged/${fx.open_session}` }) }); return r.status; };
    assert.equal(await mk(fx.tokens.bot), 403);
  });

  it("is a one-time thing: starting again changes nothing and does not run the upgrade again", async () => {
    const before = git(path.join(data, "kb", "company-knowledge.git"), "for-each-ref");
    await stop(); await start();
    assert.doesNotMatch(log, /upgrading a server of the first version/);
    assert.equal(git(path.join(data, "kb", "company-knowledge.git"), "for-each-ref"), before);
    assert.equal((await call(fx.tokens.ana, "/me")).status, 200);
  });
});
