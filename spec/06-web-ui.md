# 06 — The web UI

lore has a web UI for people. It is **read-only for knowledge** (no editing, no upload, no search:
agents write, people read) and it is where an administrator does all the administration. It is a
Vue 3 single-page app with shadcn-vue and Tailwind (shadcn's zinc theme, Inter), built to static files
(`packages/web`, `npm run build -w packages/web`) and served by the NestJS server on the **same
origin** as the API, so the cookie session needs no cross-origin settings. The design is the
canvas the project started from; where this document and the canvas differ, this document is what was built.

## Pages and where they live

Paths are chosen not to collide with the API's, which shares the origin.

| Path | Page | Who |
|---|---|---|
| `/signin`, `/signin/refused` | Sign in (one button per method that is on); "You can't sign in yet" | anyone |
| `/setup` | First start: setup code, then the first administrator | anyone, until an administrator exists |
| `/connect?request=` | Consent for an app connecting as the person | signed in |
| `/k/<slug>`, `/k/<slug>/tree/<path>` | Browse a folder, as a list or as cards (remembered per browser) | a grant |
| `/k/<slug>/file/<path>` (`?rev=<commit>` for an old version) | A document: front matter, rendered markdown | a grant |
| `/k/<slug>/history/<path>` | A file's history, and what each commit changed | a grant |
| `/my/sessions`, `/my/sessions/<id>`, `/my/account` | My sessions, one session, Your account | everyone |
| `/manage/...` | Knowledge bases, People, All sessions, Activity, Settings | administrators |

A person who is not an administrator sees only what they have: the sidebar lists the knowledge bases
they have a grant on, with the grant, and no Administration group.

## What a document shows

- **Front matter** (the YAML header) in a card above the body when the file has one, and nothing
  when it does not: keys and values in two columns, lists as badges, nested values as plain text.
- **The body** as markdown, rendered in the browser. A document's own HTML is shown as text and never
  runs; links with dangerous schemes are refused; links to other files in the same knowledge base
  (relative paths, resolved from the document's folder) open inside lore; other links open in a new tab.
- **History**: one row per commit that touched the file: when, who (the commit's email), the session
  it came from and the session's purpose (the commit message); the selected commit's changes as
  added (+, green) and removed (−, red) lines; an old version opens read-only, with a banner.
- A file that is not text, or larger than 2 MB, is not shown.

## Reading API

The pages read the same HTTP API as everything else (`/knowledge-bases/<slug>/tree|file|history|diff`;
read access is enough, and a person with no grant gets "not found"). The commit trailer
`Lore-Session: <id>` that lore writes at every commit is how history knows the session.

## Tests

Behaviour, not pixels: Playwright tests in `packages/web/e2e` drive a real browser against the
running stack and the stand-in providers (`npm run test:e2e`). Screens are compared with the canvas by
eye while building; no screenshot comparison is part of the suite.
