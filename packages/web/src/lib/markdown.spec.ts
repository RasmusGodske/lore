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
  it("(14) leaves a link whose percent-escapes are not valid UTF-8 as written instead of breaking the page", () => {
    assert.doesNotThrow(() => renderMarkdown("[x](%E0%A4.md) and [y](a/%C3%28.md) and [z](100%.md)", { slug: "k", dir: "" }));
    assert.match(renderMarkdown("[x](%E0%A4.md)", { slug: "k", dir: "" }), /href="%E0%A4.md"/);
  });
  it("shows raw HTML as text and refuses script links", () => {
    const html = renderMarkdown("<img src=x onerror=alert(1)> and [x](javascript:alert(1))", { slug: "k", dir: "" });
    assert.ok(!html.includes("<img"));
    assert.ok(!html.includes('href="javascript'));
  });
});
