import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown, resolveRelative } from "./markdown";

describe("markdown", () => {
  it("resolves relative links from a document's folder", () => {
    assert.equal(resolveRelative("customers", "acme.md"), "customers/acme.md");
    assert.equal(resolveRelative("customers", "../product/roadmap.md"), "product/roadmap.md");
    assert.equal(resolveRelative("", "./a/./b.md"), "a/b.md");
    assert.equal(resolveRelative("customers", "../../etc"), null);
  });
  it("opens links to other files inside lore and everything else outside", () => {
    const html = renderMarkdown("[a](../product/roadmap.md#q3) and [b](https://example.com/x) and [c](#top)", { slug: "customers", dir: "customers" });
    assert.match(html, /href="\/k\/customers\/file\/product\/roadmap\.md#q3" data-internal="1"/);
    assert.match(html, /href="https:\/\/example\.com\/x" target="_blank" rel="noopener noreferrer"/);
    assert.match(html, /href="#top"/);
  });
  it("shows raw HTML as text and refuses script links", () => {
    const html = renderMarkdown("<img src=x onerror=alert(1)> and [x](javascript:alert(1))", { slug: "k", dir: "" });
    assert.ok(!html.includes("<img"));
    assert.ok(!html.includes('href="javascript'));
  });
});
