/**
 * Subject: knowledge bases and grants as promised by knowledge/README.md and spec 04.
 * Tier: stack (declared below).
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, freshUser, Api } from "../../../test/support/stack";
import { randomBytes } from "node:crypto";

const stack = stackTier();

describe("knowledge bases", { skip: stack ? false : skipReason }, () => {
  let root: Api; let person: Awaited<ReturnType<typeof freshUser>>; let admin: Awaited<ReturnType<typeof freshUser>>;
  const slug = `k-${randomBytes(3).toString("hex")}`;

  before(async () => {
    root = new Api(stack!.url, stack!.adminToken);
    person = await freshUser(stack!);
    admin = await freshUser(stack!, { admin: true });
  });

  it("makes a slug from the name, and only an administrator may create one", async () => {
    assert.equal((await person.api.call("POST", "/knowledge-bases", { name: "Nope" })).status, 403);
    const r = await admin.api.call("POST", "/knowledge-bases", { name: `Product Docs ${slug}`, description: "Specs and **notes**" });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.slug, `product-docs-${slug}`);
    assert.equal(r.json.grant, "write"); // the creator can use what they made
    assert.equal((await admin.api.call("POST", "/knowledge-bases", { name: "again", slug: r.json.slug })).status, 400);
    await root.call("POST", `/knowledge-bases/${r.json.slug}/archive`);
    await root.call("DELETE", `/knowledge-bases/${r.json.slug}?confirm=${r.json.slug}`);
  });

  it("shows a person only what they have a grant on, with the grant", async () => {
    await admin.api.call("POST", "/knowledge-bases", { name: slug, slug, description: "Customers" });
    assert.deepEqual((await person.api.call("GET", "/knowledge-bases")).json, []);
    assert.equal((await person.api.call("GET", `/knowledge-bases/${slug}`)).status, 404);
    await admin.api.call("PUT", `/knowledge-bases/${slug}/grants/${person.userId}`, { level: "read" });
    const seen = (await person.api.call("GET", "/knowledge-bases")).json;
    assert.equal(seen.length, 1);
    assert.equal(seen[0].slug, slug);
    assert.equal(seen[0].grant, "read");
    assert.equal(seen[0].description, "Customers");
    await admin.api.call("PUT", `/knowledge-bases/${slug}/grants/${person.userId}`, { level: "write" });
    assert.equal((await person.api.call("GET", "/knowledge-bases")).json[0].grant, "write");
  });

  it("keeps grant management to administrators", async () => {
    assert.equal((await person.api.call("PUT", `/knowledge-bases/${slug}/grants/${person.userId}`, { level: "write" })).status, 403);
    assert.equal((await person.api.call("GET", `/knowledge-bases/${slug}/grants`)).status, 403);
    const grants = await admin.api.call("GET", `/knowledge-bases/${slug}/grants`);
    assert.ok(grants.json.some((g: any) => g.user_id === person.userId && g.level === "write"));
  });

  it("does not give an administrator access to content by being one", async () => {
    const other = `k-${randomBytes(3).toString("hex")}`;
    await root.call("POST", "/knowledge-bases", { name: other, slug: other });
    assert.equal((await admin.api.call("POST", "/sessions", { knowledge_base: other })).status, 404);
    const listed = (await admin.api.call("GET", "/knowledge-bases")).json.find((k: any) => k.slug === other);
    assert.equal(listed.grant, null); // the administrator sees it exists, to manage it
  });

  it("opens no session on an archived knowledge base, and deletes only an archived one when its slug is typed", async () => {
    const s = `k-${randomBytes(3).toString("hex")}`;
    await admin.api.call("POST", "/knowledge-bases", { name: s, slug: s });
    assert.equal((await admin.api.call("DELETE", `/knowledge-bases/${s}?confirm=${s}`)).status, 400); // not archived
    await admin.api.call("POST", `/knowledge-bases/${s}/archive`);
    assert.equal((await admin.api.call("POST", "/sessions", { knowledge_base: s })).status, 400);
    assert.equal((await admin.api.call("DELETE", `/knowledge-bases/${s}?confirm=wrong`)).status, 400);
    assert.equal((await admin.api.call("DELETE", `/knowledge-bases/${s}?confirm=${s}`)).status, 200);
    assert.equal((await admin.api.call("GET", `/knowledge-bases/${s}`)).status, 404);
  });

  it("lists the reachable knowledge bases for an agent over MCP", async () => {
    await admin.api.call("PUT", `/knowledge-bases/${slug}/grants/${person.userId}`, { level: "read" });
    const r = await fetch(`${stack!.url}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${person.api.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lore_knowledge_bases", arguments: {} } }),
    });
    const text = await r.text();
    assert.match(text, new RegExp(`slug: ${slug}`));
    assert.match(text, /grant: read/);
    assert.match(text, /Customers/);
  });
});
