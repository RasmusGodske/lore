# lore

A git-backed knowledge base that AI agents and humans read and write through sandboxed
sessions. `lore-server` runs the sessions, and agents reach it over MCP. The design is in
[`spec/`](spec/README.md); this repository is its implementation.

## Use an existing lore server

Someone running a server gives you its URL and a token. Give your agent the server as an MCP
server:

```bash
claude mcp add --transport http lore https://lore.example.com/mcp --header "Authorization: Bearer <token>"
```

Tools it gets: `lore_knowledge_bases` (the ones you may use, with your grant), `lore_session_create`
(always names a knowledge base), `lore_shell` (session_id, command), `lore_session_list`,
`lore_session_close`, and `lore_guide`. The agent only edits files; closing the session (or 30 idle
minutes) commits them under your name and lands them. The guide to how lore works arrives as the server's
instructions on connect; the same text is `GET /guide` on the API. The Open Knowledge Format
specification that documents follow is one step away from everywhere: `lore_guide` with topic
`okf`, `/usr/share/lore/OKF-SPEC.md` inside any session, or `GET /guide/okf`. Nothing forces an agent to read it, and nothing is
validated: a team reads once, writes its own conventions into its repository, and agents
follow those. Lore does not dictate what a repository contains.

### Connect claude.ai

claude.ai reaches the server from Anthropic's side rather than from your machine, so this needs
a server on a public HTTPS address. In **Settings → Connectors → Add → Add custom connector**,
give it a name and the URL `https://lore.example.com/mcp`, click **Next**, choose **no
authentication**, and then add a custom header:

```
Authorization: Bearer <token>
```

The "no authentication" choice refers to OAuth, which lore does not implement; the header is
what authenticates, and the connector dialog only offers the header field once OAuth is
declined. Mint a token for this alone (`POST /users/{id}/tokens`, or `lore-admin token create
<user> claude-ai` on the server), so it can be revoked on its own: it
lives in Anthropic's connector configuration rather than on a machine you control, and every
session it opens is attributed to its user in the audit log.

### Behind a login proxy

A deployment that already signs people in with a proxy can let it vouch for them: set
`LORE_AUTH_TRUSTED_HEADER` to the header that carries the identity and
`LORE_AUTH_TRUSTED_PROXIES` to the proxy's address, and the person it names is the user, created
on first sight and named in the audit log. Tokens keep working beside it. The proxy must be the
only route to the server; see [`deploy/README.md`](deploy/README.md), section 4.1.

Everything below is for running or developing the server.

```
packages/server/     NestJS orchestrator: knowledge bases and grants, sessions, exec, commit on close, HTTP API, MCP, lore-admin
sandbox/Dockerfile   the agent's environment (git, ripgrep, jq, python3, coreutils)
seed/                initial contents of a new knowledge base (an OKF bundle root)
openapi.json         the HTTP contract, generated from the server
docker-compose.yml   local run; the same shape deploys to the VM with LORE_SANDBOX_RUNTIME=runsc
deploy/              VM deployment: cloud-init, server creation, Caddy, backups, the guide
.devcontainer/       everything a contributor needs; docker-in-docker, stack started on create
data/                created on first run: kb/<slug>.git (bare, one per knowledge base), checkouts/<slug> (read-only checkout of main), lore.db, sessions/
```

## Develop in the devcontainer

Open the repo in VS Code and choose "Reopen in Container". The container has node 22, git,
docker-in-docker, sqlite3, ripgrep, jq, python3, gh, claude and omp baked in; on first open
it installs dependencies, builds the images, starts the stack inside its own Docker daemon,
creates an admin user `dev`, and registers the MCP server with Claude
Code. Sandboxes run under `runc` there, since gVisor cannot run inside a nested daemon.

## Run locally without the devcontainer

```bash
docker compose up -d --build
docker compose exec orchestrator lore-admin user create <you> --admin
docker compose exec orchestrator lore-admin token create <you> laptop     # prints the token once
```

An administrator then creates a knowledge base and grants people access to it
(`POST /knowledge-bases`, `PUT /knowledge-bases/<slug>/grants/<user-id>`; see `/docs`).

The orchestrator listens on `localhost:8480` (`LORE_PUBLIC_PORT` changes it) and serves its API
documentation at `/docs`. Sandboxes run under `runc` locally; set `LORE_SANDBOX_RUNTIME=runsc`
where gVisor is installed.

## Administer the server

Managing the server is admin-only and nothing an agent uses: the `/admin` routes of the HTTP
API (documented at `/docs`), and `lore-admin` inside the orchestrator container, which stays as
the break-glass path and creates the first admin:

```bash
docker compose exec orchestrator lore-admin user create alice
docker compose exec orchestrator lore-admin token create alice laptop
```

## Tests

```bash
npm test                                   # isolated tier: unit tests and the conventions test, no Docker
npm run test:stack -w packages/server      # stack tier: real sessions against the running compose stack
```

Tests live beside their subject (`*.spec.ts`) and declare their own cost; the stack tier skips
itself unless `LORE_TEST_URL` and `LORE_TEST_ADMIN_TOKEN` are set. `packages/server/test/conventions`
holds rules about the codebase itself, such as module boundaries.

## How it holds together

- One server holds several knowledge bases; a grant (Read, or Read & write) per person per
  knowledge base is checked on every call, so removing it stops their agents at once.
- Each session is a `git clone` of a knowledge base's `main`, bind-mounted into a fresh container
  with no network at all. Commands run there with `docker exec`, stdin streamed in when provided.
- Nothing is pushed. When a session closes or has been idle for 30 minutes, lore builds one
  commit from the workspace files, authored by the person, and lands it under a lock: a
  fast-forward, or an in-memory merge with `main`. A conflict leaves `main` alone and keeps the
  commit on `unmerged/<session>`, to be fixed in a session opened on that branch.
- Users, tokens, knowledge bases, grants, sessions and audit events are rows in `data/lore.db` (SQLite). Every audit row
  records who acted, from which IP, and up to 64 KB of each stream.
- The server is organised as NestJS modules under `packages/server/src/modules/`, each with a
  README saying what it hides and an `index.ts` that is its only importable surface.

## Deploy on a VM

See [`deploy/README.md`](deploy/README.md): one Ubuntu server with Docker, gVisor and Caddy,
created from `deploy/cloud-init.yml`, running the published images from
`ghcr.io/rasmusgodske/lore-server` and `lore-sandbox`, with nightly backups.

## Releases

A version tag publishes the images: `git tag v0.1.0 && git push origin v0.1.0` runs the tests
and pushes both images to the GitHub Container Registry. See `.github/workflows/release.yml`.

## Browse the knowledge directly

`data/checkouts/<slug>/` is a checkout of a knowledge base's `main` that the orchestrator refreshes
on boot and after every landing. Open it in an editor or Obsidian, grep it, but do not edit it: it is overwritten
on the next landing. Writes go through a session.

```bash
ls data/checkouts/<slug>
git clone data/kb/<slug>.git /tmp/lore && ls /tmp/lore
git --git-dir=data/kb/<slug>.git log --oneline main
sqlite3 data/lore.db 'select ts, session_id, op, cmd, exit_code from audit_events order by id desc limit 20'
```
