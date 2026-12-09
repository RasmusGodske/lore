/**
 * Subject: reading a knowledge base as the web UI does (tree, document with front matter, history, diff),
 * and who may. Tier: stack.
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, freshUser, freshKb, Api } from "../../../test/support/stack";
import { splitFrontMatter } from "./content.controller";

const stack = stackTier();

describe("front matter", () => {
  it("splits a document's YAML header from its body", () => {
    const r = splitFrontMatter("---\ntitle: Acme\ntags: [a, b]\nowner: { name: Ana }\n---\n# Acme\n\nText\n");
    assert.deepEqual(r.front_matter, { title: "Acme", tags: ["a", "b"], owner: { name: "Ana" } });
    assert.equal(r.body, "# Acme\n\nText\n");
  });
  it("shows a file without a header, or with one that does not parse, whole", () => {
    assert.deepEqual(splitFrontMatter("# Just text\n"), { front_matter: null, body: "# Just text\n" });
    assert.equal(splitFrontMatter("---\n: : :\n  - [\n---\nbody").front_matter, null);
    assert.equal(splitFrontMatter("---\n- a\n- b\n---\nbody").front_matter, null, "a list is not a header");
  });
});

describe("reading a knowledge base", { skip: stack ? false : skipReason }, () => {
  let kb: string; let writer: Api; let reader: Api; let stranger: Api; let writerEmail: string;
  const commit = async (purpose: string, cmd: string) => {
    const id = await writer.createSession(kb, purpose);
    await writer.exec(id, cmd);
    const closed = await writer.close(id);
    assert.equal(closed.json.changes, "committed", closed.text);
    return id;
  };
  let first = ""; let second = "";

  before(async () => {
    kb = await freshKb(stack!);
    const w = await freshUser(stack!, { grants: { [kb]: "write" } }); writer = w.api; writerEmail = w.email;
    reader = (await freshUser(stack!, { grants: { [kb]: "read" } })).api;
    stranger = (await freshUser(stack!)).api;
    first = await commit("Add Acme", `mkdir -p customers && printf -- '---\\ntitle: Acme\\ntype: Customer\\ntags: [a, b]\\n---\\n# Acme\\n\\nHello\\n' > customers/acme.md && echo plain > notes.txt`);
    second = await commit("Say more about Acme", `printf -- '---\\ntitle: Acme\\ntype: Customer\\ntags: [a, b]\\n---\\n# Acme\\n\\nHello again\\n' > customers/acme.md`);
  });

  it("lists a folder, folders first, with when each last changed and who changed it", async () => {
    const root = await reader.call("GET", `/knowledge-bases/${kb}/tree`);
    assert.equal(root.status, 200, root.text);
    assert.deepEqual(root.json.map((e: any) => [e.name, e.type]), [["customers", "dir"], ["index.md", "file"], ["notes.txt", "file"]]);
    const customers = root.json[0];
    assert.equal(customers.changed_by, writerEmail);
    assert.ok(Date.parse(customers.last_changed) > Date.now() - 600_000);
    const sub = await reader.call("GET", `/knowledge-bases/${kb}/tree?path=customers`);
    assert.deepEqual(sub.json.map((e: any) => e.path), ["customers/acme.md"]);
    assert.equal(sub.json[0].name, "acme.md");
    assert.equal((await reader.call("GET", `/knowledge-bases/${kb}/tree?path=nope`)).status, 404);
  });

  it("reads a document with its front matter and body, and an older version of it", async () => {
    const now = await reader.call("GET", `/knowledge-bases/${kb}/file?path=customers/acme.md`);
    assert.deepEqual(now.json.front_matter, { title: "Acme", type: "Customer", tags: ["a", "b"] });
    assert.equal(now.json.body, "# Acme\n\nHello again\n");
    const hist = (await reader.call("GET", `/knowledge-bases/${kb}/history?path=customers/acme.md`)).json;
    const old = await reader.call("GET", `/knowledge-bases/${kb}/file?path=customers/acme.md&rev=${hist[1].sha}`);
    assert.equal(old.json.body, "# Acme\n\nHello\n");
    assert.equal((await reader.call("GET", `/knowledge-bases/${kb}/file?path=customers/none.md`)).status, 404);
    assert.equal((await reader.call("GET", `/knowledge-bases/${kb}/file?path=notes.txt`)).json.front_matter, null);
  });

  it("gives a file's history with who, the session and its purpose, and what each commit changed", async () => {
    const hist = (await reader.call("GET", `/knowledge-bases/${kb}/history?path=customers/acme.md`)).json;
    assert.deepEqual(hist.map((c: any) => [c.subject, c.by, c.session]), [["Say more about Acme", writerEmail, second], ["Add Acme", writerEmail, first]]);
    const diff = await reader.call("GET", `/knowledge-bases/${kb}/diff?path=customers/acme.md&sha=${hist[0].sha}`);
    assert.match(diff.json.diff, /^diff --git/);
    assert.match(diff.json.diff, /^-Hello$/m);
    assert.match(diff.json.diff, /^\+Hello again$/m);
  });

  it("reads nothing without a grant, and refuses paths that climb out", async () => {
    for (const p of ["tree", "file?path=index.md", "history", "diff?path=index.md&sha=abcdef1"]) assert.equal((await stranger.call("GET", `/knowledge-bases/${kb}/${p}`)).status, 404, p);
    for (const bad of ["../../etc/passwd", ".git/config", "customers/../../x"]) assert.equal((await reader.call("GET", `/knowledge-bases/${kb}/file?path=${encodeURIComponent(bad)}`)).status, 400, bad);
    assert.equal((await reader.call("GET", `/knowledge-bases/${kb}/file?path=index.md&rev=--output=/tmp/x`)).status, 400);
  });
});
