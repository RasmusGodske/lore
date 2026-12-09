/**
 * Subject: the activity log and the session lists the admin pages read (timeline/README.md, spec 04). Tier: stack.
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, freshUser, freshKb, Api } from "../../../test/support/stack";

const stack = stackTier();

describe("activity log and session lists", { skip: stack ? false : skipReason }, () => {
  let kb: string; let a: Awaited<ReturnType<typeof freshUser>>; let b: Awaited<ReturnType<typeof freshUser>>; let admin: Api; let root: Api;
  const ids: string[] = [];

  before(async () => {
    kb = await freshKb(stack!);
    a = await freshUser(stack!, { grants: { [kb]: "write" } }); b = await freshUser(stack!, { grants: { [kb]: "write" } });
    admin = (await freshUser(stack!, { admin: true })).api; root = new Api(stack!.url, stack!.adminToken);
    for (let i = 0; i < 3; i++) {
      const id = await a.api.createSession(kb, `purpose ${i}`);
      await a.api.exec(id, `echo "line ${i} of a long command" > f${i}.md; echo printed-${i}`);
      await a.api.close(id); ids.push(id);
    }
    const other = await b.api.createSession(kb, "someone else's"); await b.api.exec(other, "ls"); await b.api.close(other);
    // a conflicting pair, so there is a commit kept on a side branch
    const x = await a.api.createSession(kb, "x"); const y = await a.api.createSession(kb, "y");
    await a.api.exec(x, "echo one > clash.md"); await a.api.exec(y, "echo two > clash.md");
    await a.api.close(x); await a.api.close(y); ids.push(x, y);
  });

  it("pages a person's own sessions, newest first, and filters them", async () => {
    const r = await a.api.call("GET", `/sessions/search?kb=${kb}&per_page=2&page=1`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.total, 5);
    assert.equal(r.json.items.length, 2);
    assert.equal(r.json.items[0].id, ids[4], "newest first");
    assert.ok(r.json.items.every((s: any) => s.user_email === a.name));
    const p3 = await a.api.call("GET", `/sessions/search?kb=${kb}&per_page=2&page=3`);
    assert.equal(p3.json.items.length, 1);
    assert.equal((await a.api.call("GET", `/sessions/search?kb=${kb}&changes=unmerged`)).json.total, 1);
    assert.equal((await a.api.call("GET", `/sessions/search?kb=${kb}&state=open`)).json.total, 0);
    assert.equal((await a.api.call("GET", `/sessions/search?kb=${kb}&state=closed`)).json.total, 5);
  });

  it("gives everyone only their own, and an administrator everyone's with a person filter", async () => {
    assert.equal((await a.api.call("GET", `/sessions/search?kb=${kb}&scope=all`)).json.total, 5, "asking for all does not widen it for a non-administrator");
    const all = await admin.call("GET", `/sessions/search?kb=${kb}&scope=all`);
    assert.equal(all.json.total, 6);
    assert.equal((await admin.call("GET", `/sessions/search?kb=${kb}&scope=all&person=${b.name}`)).json.total, 1);
    assert.equal((await admin.call("GET", `/sessions/search?kb=${kb}`)).json.total, 0, "scope defaults to the administrator's own");
  });

  it("lists one session's events newest first, with a command's output fetched on demand", async () => {
    const ev = await a.api.call("GET", `/sessions/${ids[0]}/events`);
    assert.equal(ev.status, 200, ev.text);
    assert.deepEqual(ev.json.items.map((e: any) => e.op), ["commit", "close", "exec", "create"], "newest first: lore commits after closing");
    const exec = ev.json.items.find((e: any) => e.op === "exec");
    assert.match(exec.cmd, /long command/);
    assert.equal(exec.exit_code, 0);
    assert.equal(exec.has_output, true);
    const out = await a.api.call("GET", `/sessions/${ids[0]}/events/${exec.id}/output`);
    assert.equal(out.json.stdout.trim(), "printed-0");
    assert.equal((await b.api.call("GET", `/sessions/${ids[0]}/events`)).status, 404, "someone else's session is not found");
    assert.equal((await b.api.call("GET", `/sessions/${ids[0]}/events/${exec.id}/output`)).status, 404);
    assert.equal((await a.api.call("GET", `/sessions/${ids[0]}/events?per_page=1&page=2`)).json.items.length, 1);
  });

  it("puts sign-ins, sessions, commands and commits in one admin-only log, and filters it", async () => {
    assert.equal((await a.api.call("GET", "/admin/activity")).status, 403);
    const all = await root.call("GET", `/admin/activity?kb=${kb}&per_page=200`);
    assert.equal(all.status, 200, all.text);
    const kinds = new Set(all.json.items.map((e: any) => e.kind));
    for (const k of ["session-opened", "command", "session-closed", "commit", "commit-side-branch"]) assert.ok(kinds.has(k), `${k} in ${[...kinds]}`);
    const cmd = all.json.items.find((e: any) => e.kind === "command" && /line 1 of a long command/.test(e.detail ?? ""));
    assert.ok(cmd, "a command is shown in full");
    assert.equal(cmd.person, a.name); // a machine account has a name, no email
    assert.equal(cmd.knowledge_base, kb);
    assert.equal(cmd.session, ids[1]);
    const commits = await root.call("GET", `/admin/activity?kb=${kb}&kind=commits&per_page=200`);
    assert.ok(commits.json.items.length >= 4 && commits.json.items.every((e: any) => e.kind === "commit" || e.kind === "commit-side-branch"));
    assert.ok(commits.json.items.some((e: any) => e.kind === "commit-side-branch" && /unmerged\//.test(e.detail)));
    const mine = await root.call("GET", `/admin/activity?kb=${kb}&person=${b.name}&per_page=200`);
    assert.ok(mine.json.items.length > 0 && mine.json.items.every((e: any) => e.person === b.name));
    const ts = all.json.items.map((e: any) => e.ts);
    assert.deepEqual(ts, [...ts].sort().reverse(), "newest first");
    const page2 = await root.call("GET", `/admin/activity?kb=${kb}&per_page=3&page=2`);
    assert.equal(page2.json.items.length, 3);
    assert.equal(page2.json.total, all.json.total);
  });

  it("shows a person's last sign-in on the list of people", async () => {
    const users = (await root.call("GET", "/admin/users")).json as any[];
    assert.ok(users.every((u) => "last_sign_in_at" in u && "last_sign_in_method" in u));
    assert.equal((await root.call("GET", `/admin/users/${a.userId}`)).json.id, a.userId);
  });
});
