/**
 * Subject: the session lifecycle as promised by sessions/README.md and spec 02/03.
 * Tier: stack (declared below). Drives a running orchestrator with real sandboxes.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, freshUser, freshKb, Api } from "../../../test/support/stack";

const stack = stackTier();

describe("sessions", { skip: stack ? false : skipReason }, () => {
  let kb: string;
  let owner: Api; let ownerName: string; let ownerId: string; let reader: Api; let stranger: Api; let admin: Api; let root: Api;
  const opened: string[] = [];

  before(async () => {
    kb = await freshKb(stack!);
    const o = await freshUser(stack!, { grants: { [kb]: "write" } });
    owner = o.api; ownerName = o.email; ownerId = o.userId;
    reader = (await freshUser(stack!, { grants: { [kb]: "read" } })).api;
    stranger = (await freshUser(stack!)).api;
    admin = (await freshUser(stack!, { admin: true })).api;
    root = new Api(stack!.url, stack!.adminToken);
  });
  after(async () => { for (const id of opened) await root.close(id).catch(() => undefined); });

  const open = async (api: Api, purpose: string, extra: Record<string, unknown> = {}) => { const id = await api.createSession(kb, purpose, extra); opened.push(id); return id; };
  const mainFile = async (path: string) => {
    const s = await open(owner, "reading main");
    const r = await owner.exec(s, `cat ${path}`);
    await owner.close(s);
    return r.json;
  };

  it("creates a session whose workspace is a copy of the knowledge base, with no way to push and no network", async () => {
    const id = await open(owner, "workspace shape");
    const r = await owner.exec(id, "test -f index.md && echo index-ok; git remote get-url origin; getent hosts example.com || echo no-network; cat /proc/net/dev | wc -l");
    assert.equal(r.json.exit_code, 0, r.text);
    assert.match(r.json.stdout, /index-ok/);
    assert.match(r.json.stdout, /unreachable/);
    assert.match(r.json.stdout, /no-network/);
  });

  it("runs as an unprivileged user with a read-only root filesystem", async () => {
    const id = await open(owner, "isolation");
    const r = await owner.exec(id, "id -u; touch /usr/bin/x 2>&1; echo exit=$?; head -1 /usr/share/lore/OKF-SPEC.md");
    assert.match(r.json.stdout, /^1000\n/);
    assert.match(r.json.stdout, /Open Knowledge Format/);
    assert.match(r.json.stdout, /[Rr]ead-only file system|Permission denied/);
  });

  it("passes a command's non-zero exit and stderr through as a successful call", async () => {
    const id = await open(owner, "passthrough");
    const r = await owner.exec(id, "cat topics/nope.md");
    assert.equal(r.status, 200);
    assert.equal(r.json.exit_code, 1);
    assert.match(r.json.stderr, /No such file or directory/);
  });

  it("streams stdin into the command", async () => {
    const id = await open(owner, "stdin");
    const r = await owner.execStdin(id, "cat > notes.md && wc -c < notes.md", Buffer.from("hello stdin\n"));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.stdin_bytes, 12);
    assert.equal(r.json.stdout.trim(), "12");
  });

  it("reports a command timeout as transport error 103", async () => {
    const id = await open(owner, "timeout");
    const r = await owner.exec(id, "sleep 30", { timeout_ms: 1000 });
    assert.equal(r.status, 504);
    assert.equal(r.json.error.code, 103);
  });

  it("commits what changed when the session closes, as the person, with the purpose as message", async () => {
    const id = await open(owner, "Add a note about closing");
    await owner.exec(id, `mkdir -p topics && printf -- '---\\ntitle: T\\ntype: Topic\\n---\\n' > topics/${id}.md`);
    const closed = await owner.close(id);
    assert.equal(closed.json.changes, "committed", closed.text);
    assert.match(closed.json.commit, /^[0-9a-f]{40}$/);
    const seen = await mainFile(`topics/${id}.md`);
    assert.equal(seen.exit_code, 0);
    const log = await owner.call("GET", `/sessions/${id}/log?format=json`);
    const commit = log.json.find((e: any) => e.op === "commit");
    assert.equal(commit.result, "landed");
    assert.equal(commit.author, ownerName);
    const s = await open(owner, "inspect history");
    const h = await owner.exec(s, `git log -1 --format='%an|%ae|%cn|%ce|%s' origin/main`);
    assert.equal(h.json.stdout.trim(), `${ownerName}|${ownerName}|${ownerName}|${ownerName}|Add a note about closing`);
  });

  it("commits nothing when nothing changed", async () => {
    const id = await open(owner, "no change");
    await owner.exec(id, "ls");
    const closed = await owner.close(id);
    assert.equal(closed.json.changes, "none");
  });

  it("never lets a session's own .git change what lore commits", async () => {
    const id = await open(owner, "hostile git directory");
    await owner.exec(id, `printf '#!/bin/sh\\ntouch /tmp/pwned\\n' > .git/hooks/pre-commit; chmod +x .git/hooks/pre-commit; git config core.fsmonitor 'touch /tmp/pwned2'; echo ok > hostile-${id}.md`);
    const closed = await owner.close(id);
    assert.equal(closed.json.changes, "committed", closed.text);
    assert.equal((await mainFile(`hostile-${id}.md`)).stdout.trim(), "ok");
  });

  it("keeps a conflicting commit on unmerged/<session>, and the person's agent fixes it from there", async () => {
    const a = await open(owner, "conflict a");
    const b = await open(owner, "conflict b");
    const file = `conflict-${a}.md`;
    await owner.exec(a, `printf 'one\\ntwo\\nthree\\n' > ${file}`);
    assert.equal((await owner.close(a)).json.changes, "committed");
    // b was opened before a landed, and edits a file that does not exist for it: both add the same file differently
    await owner.exec(b, `printf 'uno\\ndos\\ntres\\n' > ${file}`);
    const closed = await owner.close(b);
    assert.equal(closed.json.changes, "unmerged", closed.text);
    assert.equal(closed.json.unmerged_branch, `unmerged/${b}`);
    assert.equal((await mainFile(file)).stdout, "one\ntwo\nthree\n"); // main untouched
    const listed = await owner.call("GET", "/sessions?all=true");
    assert.equal(listed.json.find((s: any) => s.id === b).changes, "unmerged");

    const fix = await open(owner, "fix the conflict", { branch: `unmerged/${b}` });
    // lore made the merge of main into the branch; where they disagree the file carries conflict markers
    const state = await owner.exec(fix, `cat ${file}`);
    assert.match(state.json.stdout, /<<<<<<<[\s\S]*=======[\s\S]*>>>>>>>/);
    assert.ok(state.json.stdout.includes("uno") && state.json.stdout.includes("one"), "both sides are in the file");
    await owner.exec(fix, `printf 'one\\ntwo\\nthree\\nuno\\ndos\\ntres\\n' > ${file}`);
    const fixed = await owner.close(fix);
    assert.equal(fixed.json.changes, "committed", fixed.text);
    assert.equal((await mainFile(file)).stdout, "one\ntwo\nthree\nuno\ndos\ntres\n");
    assert.equal((await owner.call("GET", `/sessions/${b}`)).json.changes, "fixed");
    assert.equal((await owner.call("POST", "/sessions", { knowledge_base: kb, branch: `unmerged/${b}` })).status, 400); // the branch is gone
  });

  it("merges a commit with changes made since the session opened when they do not overlap", async () => {
    const a = await open(owner, "merge a");
    const b = await open(owner, "merge b");
    await owner.exec(a, `echo A > merge-a-${a}.md`);
    await owner.exec(b, `echo B > merge-b-${b}.md`);
    assert.equal((await owner.close(a)).json.changes, "committed");
    assert.equal((await owner.close(b)).json.changes, "committed");
    assert.equal((await mainFile(`merge-a-${a}.md`)).stdout.trim(), "A");
    assert.equal((await mainFile(`merge-b-${b}.md`)).stdout.trim(), "B");
  });

  it("gives a Read grant a session that reads but never commits", async () => {
    const id = await open(reader, "reading only");
    const created = await reader.call("GET", `/sessions/${id}`);
    assert.equal(created.json.grant, "read");
    await reader.exec(id, `echo nope > reader-${id}.md`);
    assert.equal((await reader.close(id)).json.changes, "none");
    assert.notEqual((await mainFile(`reader-${id}.md`)).exit_code, 0);
  });

  it("answers a person with no grant as if the knowledge base did not exist", async () => {
    const r = await stranger.call("POST", "/sessions", { knowledge_base: kb });
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 102);
    const missing = await stranger.call("POST", "/sessions", { knowledge_base: "does-not-exist" });
    assert.equal(missing.json.error.message.replace("does-not-exist", kb), r.json.error.message);
    assert.equal((await stranger.call("GET", "/knowledge-bases")).json.length, 0);
  });

  it("requires the knowledge base to be named", async () => {
    const r = await owner.call("POST", "/sessions", { purpose: "no kb" });
    assert.equal(r.status, 400);
  });

  it("shows a person only their own sessions; an administrator sees all; only the owner or an admin operates one", async () => {
    const id = await open(owner, "ownership");
    assert.equal((await reader.call("GET", `/sessions/${id}`)).status, 404);
    assert.equal((await reader.call("GET", `/sessions/${id}/log`)).status, 404);
    assert.equal((await reader.call("GET", "/sessions?all=true")).json.some((s: any) => s.id === id), false);
    assert.equal((await owner.call("GET", "/sessions")).json.some((s: any) => s.id === id), true);
    const denied = await reader.exec(id, "ls");
    assert.equal(denied.status, 404, "someone else's session does not exist for them");
    assert.equal((await reader.close(id)).status, 404);
    assert.equal((await admin.exec(id, "true")).status, 403, "an administrator never types into someone else's session");
    assert.equal((await admin.call("GET", `/sessions/${id}`)).status, 200, "but sees that it exists");
  });

  it("stops a person's sessions from committing the moment their write grant is removed", async () => {
    const u = await freshUser(stack!, { grants: { [kb]: "write" } });
    const id = await open(u.api, "grant removed");
    await u.api.exec(id, `echo late > late-${id}.md`);
    await root.call("DELETE", `/knowledge-bases/${kb}/grants/${u.userId}`);
    assert.equal((await u.api.call("POST", "/sessions", { knowledge_base: kb })).status, 404);
    assert.equal((await u.api.close(id)).json.changes, "none");
    assert.notEqual((await mainFile(`late-${id}.md`)).exit_code, 0);
  });

  it("answers an unknown session with 404 and transport code 102", async () => {
    const r = await owner.exec("nope99", "ls");
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 102);
  });

  it("keeps the closed session on record with its commands", async () => {
    const id = await open(owner, "stays on record");
    await owner.exec(id, "echo recorded");
    await owner.close(id);
    const log = await owner.call("GET", `/sessions/${id}/log?format=json`);
    assert.ok(log.json.some((e: any) => e.op === "exec" && /recorded/.test(e.cmd)));
  });
});
