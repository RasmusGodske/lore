/**
 * Subject: regressions found by the independent review (sessions side): what a session may do after access changes, who may type into it,
 * what an administrator without a grant may read, fixing a side branch, a sandbox that dies, closing twice. Tier: stack.
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { stackTier, skipReason, freshUser, freshKb, Api } from "../../../test/support/stack";

const stack = stackTier();

describe("review: sessions", { skip: stack ? false : skipReason }, () => {
  let kb: string; let alice: Awaited<ReturnType<typeof freshUser>>; let bob: Awaited<ReturnType<typeof freshUser>>;
  let admin: Awaited<ReturnType<typeof freshUser>>; let root: Api;

  before(async () => {
    root = new Api(stack!.url, stack!.adminToken);
    kb = await freshKb(stack!);
    alice = await freshUser(stack!, { grants: { [kb]: "write" } });
    bob = await freshUser(stack!, { grants: { [kb]: "read" } });
    admin = await freshUser(stack!, { admin: true }); // an administrator with NO grant on kb
  });

  const mainFile = async (slug: string, file: string) => {
    const r = await alice.api.call("GET", `/knowledge-bases/${slug}/file?path=${file}`);
    return r.status === 200 ? (r.json.text as string) : null;
  };
  const commit = async (api: Api, slug: string, purpose: string, cmd: string) => { const id = await api.createSession(slug, purpose); await api.exec(id, cmd); return (await api.close(id)).json; };

  it("(4) an administrator without a grant cannot run commands in someone's session, nor read what it printed", async () => {
    const id = await alice.api.createSession(kb, "secret work");
    await alice.api.exec(id, "echo top-secret-content > secret.md; cat secret.md");
    assert.equal((await admin.api.exec(id, "cat secret.md")).status, 403);
    assert.equal((await admin.api.execStdin(id, "cat", Buffer.from("x"))).status, 403);
    assert.equal((await admin.api.call("GET", `/knowledge-bases/${kb}/tree`)).status, 404, "no grant: no content");
    const events = (await admin.api.call("GET", `/sessions/${id}/events`)).json;
    const execEvent = events.items.find((e: any) => e.op === "exec");
    assert.equal((await admin.api.call("GET", `/sessions/${id}/events/${execEvent.id}/output`)).status, 403);
    assert.equal((await admin.api.call("GET", `/sessions/${id}/log?format=json`)).status, 403);
    assert.equal((await alice.api.call("GET", `/sessions/${id}/events/${execEvent.id}/output`)).json.stdout.trim(), "top-secret-content");
    // with a grant of their own they may read it, still not type
    await root.call("PUT", `/knowledge-bases/${kb}/grants/${admin.userId}`, { level: "read" });
    assert.equal((await admin.api.call("GET", `/sessions/${id}/events/${execEvent.id}/output`)).status, 200);
    assert.equal((await admin.api.exec(id, "true")).status, 403);
    await root.call("DELETE", `/knowledge-bases/${kb}/grants/${admin.userId}`);
    assert.equal((await admin.api.close(id)).status, 200, "an administrator may still end a session");
  });

  it("(5) removing a grant ends the person's open session at their next command", async () => {
    const u = await freshUser(stack!, { grants: { [kb]: "write" } });
    const id = await u.api.createSession(kb, "grant removed");
    assert.equal((await u.api.exec(id, "echo one > g1.md")).json.exit_code, 0);
    await root.call("DELETE", `/knowledge-bases/${kb}/grants/${u.userId}`);
    assert.equal((await u.api.exec(id, "cat index.md")).status, 404);
    const s = (await root.call("GET", `/sessions/search?scope=all&kb=${kb}&per_page=100`)).json.items.find((x: any) => x.id === id);
    assert.equal(s.state, "closed");
    assert.equal(s.changes, "none", "its work is discarded, as at close");
    assert.equal(await mainFile(kb, "g1.md"), null);
  });

  it("(5) archiving the knowledge base ends open sessions at their next command", async () => {
    const slug = await freshKb(stack!);
    const u = await freshUser(stack!, { grants: { [slug]: "write" } });
    const id = await u.api.createSession(slug, "to be archived");
    await root.call("POST", `/knowledge-bases/${slug}/archive`);
    assert.equal((await u.api.exec(id, "ls")).status, 404);
  });

  it("(2) fixing a side branch cannot silently drop what main gained: lore merges main into the workspace itself", async () => {
    const slug = await freshKb(stack!);
    const a = await freshUser(stack!, { grants: { [slug]: "write" } });
    const s1 = await a.api.createSession(slug, "first"); const s2 = await a.api.createSession(slug, "second");
    await a.api.exec(s1, "echo from-first > clash.md"); await a.api.exec(s2, "echo from-second > clash.md");
    assert.equal((await a.api.close(s1)).json.changes, "committed");
    const second = (await a.api.close(s2)).json;
    assert.equal(second.changes, "unmerged");
    // meanwhile main gains a file the fix will not mention
    await commit(a.api, slug, "precious", "echo precious-content > precious.md");
    const fix = await a.api.createSession(slug, "fix", { branch: second.unmerged_branch });
    const ws = await a.api.exec(fix, "ls; grep -c '<<<<<<<' clash.md");
    assert.match(ws.json.stdout, /precious\.md/, "main's new file is already in the workspace");
    assert.match(ws.json.stdout, /\n1\n$/, "the conflict is marked in the file");
    await a.api.exec(fix, "echo resolved > clash.md"); // the agent never mentions precious.md and never runs git merge
    const closed = (await a.api.close(fix)).json;
    assert.equal(closed.changes, "committed", JSON.stringify(closed));
    const main = (p: string) => a.api.call("GET", `/knowledge-bases/${slug}/file?path=${p}`).then((r) => r.json.text);
    assert.equal(await main("precious.md"), "precious-content\n", "main kept what it had gained");
    assert.equal(await main("clash.md"), "resolved\n");
  });

  it("(N2) a fix session that leaves the conflict markers in does not land them: it waits on its side branch, with the reason", async () => {
    const slug = await freshKb(stack!);
    const a = await freshUser(stack!, { grants: { [slug]: "write" } });
    const s1 = await a.api.createSession(slug, "one"); const s2 = await a.api.createSession(slug, "two");
    await a.api.exec(s1, "echo from-one > clash.md"); await a.api.exec(s2, "echo from-two > clash.md");
    await a.api.close(s1);
    const second = (await a.api.close(s2)).json;
    const fix = await a.api.createSession(slug, "fix without resolving", { branch: second.unmerged_branch });
    await a.api.exec(fix, "echo unrelated > other.md"); // the markers in clash.md stay
    const via = await mcp(a.api.token, "lore_session_close", { session_id: fix });
    assert.match(via.text, /kept on the side branch unmerged\//);
    assert.match(via.text, /conflict markers/);
    const main = await a.api.call("GET", `/knowledge-bases/${slug}/file?path=clash.md`);
    assert.equal(main.json.text, "from-one\n", "main still holds the first one, not the markers");
    const s = (await a.api.call("GET", `/sessions/${fix}`)).json;
    assert.deepEqual([s.changes, s.state], ["unmerged", "closed"]);
    assert.notEqual(s.unmerged_branch, second.unmerged_branch);
  });

  it("(3) a sandbox that dies does not take the session's work with it: it is committed", async () => {
    const id = await alice.api.createSession(kb, "work in a sandbox that dies");
    await alice.api.exec(id, "echo survived > survivor.md");
    execFileSync("docker", ["kill", `lore-sess-${id}`], { stdio: "ignore" });
    const r = await alice.api.exec(id, "ls");
    assert.notEqual(r.status, 200);
    const s = (await alice.api.call("GET", `/sessions/${id}`)).json;
    assert.deepEqual([s.state, s.changes], ["closed", "committed"]);
    assert.equal(await mainFile(kb, "survivor.md"), "survived\n");
  });

  it("(17) closing a session twice at once ends it once", async () => {
    const id = await alice.api.createSession(kb, "closed twice");
    await alice.api.exec(id, "echo once > once.md");
    const [a, b] = await Promise.all([alice.api.close(id), alice.api.close(id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 404]);
    const s = (await alice.api.call("GET", `/sessions/${id}`)).json;
    assert.deepEqual([s.state, s.changes], ["closed", "committed"]);
  });

  it("(8) a nested repository or an escaping symlink in a workspace does not reach the commit", async () => {
    const other = await freshKb(stack!);
    const id = await alice.api.createSession(kb, "hostile files");
    await alice.api.exec(id, `mkdir probe && printf 'gitdir: /srv/lore/kb/${other}.git\\n' > probe/.git; ln -s /etc/passwd abs-link.md; ln -s ../../../x up-link.md; echo fine > fine.md; ln -s fine.md ok-link.md`);
    const closed = (await alice.api.close(id)).json;
    assert.equal(closed.changes, "committed");
    const tree = (await alice.api.call("GET", `/knowledge-bases/${kb}/tree`)).json.map((e: any) => e.name);
    assert.ok(tree.includes("fine.md") && tree.includes("ok-link.md"), "a relative link inside the tree is kept");
    for (const bad of ["probe", "abs-link.md", "up-link.md"]) assert.ok(!tree.includes(bad), `${bad} left out`);
  });

  /** One MCP tool call as a bearer token holder, the way an agent makes it. */
  const mcp = async (token: string, name: string, args: Record<string, unknown>) => {
    const r = await fetch(`${stack!.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "x-forwarded-for": `198.18.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    const text = await r.text();
    return { text, isError: /"isError":\s*true/.test(text) };
  };

  it("(N1) nobody but the owner or an administrator can close a session, over MCP as over HTTP: no route skips the check", async () => {
    const id = await alice.api.createSession(kb, "alice's, not bob's");
    await alice.api.exec(id, "echo alices-work > alices.md");
    const closed = await mcp(bob.api.token, "lore_session_close", { session_id: id });
    assert.equal(closed.isError, true, closed.text);
    assert.match(closed.text, /not found/);
    const still = await alice.api.exec(id, "cat alices.md");
    assert.equal(still.json.stdout.trim(), "alices-work", "alice's session is still hers and still open");
    const shell = await mcp(bob.api.token, "lore_shell", { session_id: id, command: "cat alices.md" });
    assert.equal(shell.isError, true);
    assert.equal((await mcp(alice.api.token, "lore_session_close", { session_id: id })).isError, false, "its owner can");
  });

  it("(N1) counts a person's guesses at session ids, and slows them down", async () => {
    const ip = `198.18.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
    const probe = () => fetch(`${stack!.url}/sessions/zzzzzz/events`, { headers: { authorization: `Bearer ${bob.api.token}`, "x-forwarded-for": ip } });
    let last = 404; let n = 0;
    while (last === 404 && n < 30 * Number(process.env.LORE_TEST_RATE_SCALE ?? 10) + 5) { last = (await probe()).status; n++; }
    assert.equal(last, 429);
  });
});

describe("review: what a server failure tells the caller (L1)", { skip: stack ? false : skipReason }, () => {
  it("a broken repository answers with a fixed message and a reference, never paths or git's own words, over HTTP and MCP; the detail is in the log", async () => {
    const slug = await freshKb(stack!);
    const u = await freshUser(stack!, { grants: { [slug]: "read" } });
    execFileSync("docker", ["exec", "lore-server", "rm", "-rf", `/srv/lore/kb/${slug}.git`], { stdio: "ignore" });
    const http = await u.api.call("POST", "/sessions", { knowledge_base: slug });
    assert.equal(http.status >= 500, true, http.text);
    assert.equal(http.json.error.code, 100);
    const mcp = await fetch(`${stack!.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${u.api.token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "x-forwarded-for": u.api.ip }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lore_session_create", arguments: { knowledge_base: slug } } }) });
    const both = `${http.text}\n${await mcp.text()}`;
    for (const leak of ["/srv/lore", ".git", "fatal", "docker", "clone", "ENOENT", slug + ".git"]) assert.ok(!both.includes(leak), `the reply must not contain ${leak}: ${both.slice(0, 300)}`);
    assert.match(both, /could not complete this; ask an administrator/);
    const ref = /reference ([0-9a-f]{8})/.exec(http.text)?.[1];
    assert.ok(ref, "a reference to look up");
    const log = execFileSync("bash", ["-c", "docker logs --since 2m lore-server 2>&1"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); // errors go to the error stream
    assert.ok(log.includes(`reference ${ref}`) && /does not exist|clone/.test(log.slice(log.indexOf(`reference ${ref}`) - 600, log.indexOf(`reference ${ref}`) + 600)), "the detail went to the log under the reference");
  });
});
