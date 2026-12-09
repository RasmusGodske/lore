import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: false, linkify: true, typographer: false });

/** Resolve a relative link from a document's folder: "../a/b.md" from "customers/acme.md" is "a/b.md". Null if it escapes the knowledge base. */
export function resolveRelative(fromDir: string, href: string): string | null {
  const parts = fromDir ? fromDir.split("/") : [];
  for (const seg of href.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(seg);
  }
  return parts.join("/");
}

/**
 * Markdown to HTML, safely: raw HTML in a document is shown as text, dangerous link schemes are refused,
 * external links open in a new tab, and a relative link to another file in the same knowledge base becomes a link inside lore.
 */
export function renderMarkdown(source: string, ctx: { slug: string; dir: string }): string {
  const env = {};
  const tokens = md.parse(source, env);
  for (const t of tokens) for (const c of t.children ?? []) {
    if (c.type !== "link_open") continue;
    const href = c.attrGet("href") ?? "";
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) { c.attrSet("target", "_blank"); c.attrSet("rel", "noopener noreferrer"); continue; }
    if (href.startsWith("#") || !href) continue;
    const [pathPart, hash] = href.split("#");
    let decoded: string;
    try { decoded = decodeURIComponent(pathPart); } catch { continue; } // a stray % in a link: leave it as written
    const target = resolveRelative(href.startsWith("/") ? "" : ctx.dir, decoded);
    if (target === null) continue;
    const isDoc = /\.[a-z0-9]+$/i.test(target);
    c.attrSet("href", `/k/${ctx.slug}/${isDoc ? "file" : "tree"}/${target.split("/").map(encodeURIComponent).join("/")}${hash ? `#${hash}` : ""}`);
    c.attrSet("data-internal", "1");
  }
  return md.renderer.render(tokens, md.options, env);
}
