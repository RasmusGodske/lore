# lore

A shared knowledge base that AI agents and people use together. Knowledge is plain markdown in git
repositories, one per **knowledge base**; agents read and write it through sandboxed sessions over MCP,
people read it in a web UI, and an administrator runs everything from the same UI. The design is in
[`spec/`](spec/README.md); this repository is its implementation.

- **Several knowledge bases** on one server. A **grant** (Read, or Read & write) per person per knowledge
  base is checked on every call, so removing it stops that person's agents at once.
- **People sign in with OpenID Connect** (Google, Authentik, Microsoft Entra ID, any other provider). Only
  people an administrator has added can sign in; nothing is created by signing in.
- **Agents connect by signing in.** Claude and any other MCP client connect to the server's `/mcp` address
  as the person, through the standard MCP authorization flow; no token is copied by hand.
- **A web UI** (Vue, served by the server itself) to browse knowledge bases and documents and their history,
  see sessions, and, for administrators, manage people, grants, knowledge bases, sign-in methods, gateways,
  backups and the activity log. It is read-only for knowledge: agents write, people read.
- **Sandboxed sessions.** Each session is a copy of one knowledge base in a container with no network at all
  (gVisor on a deployment). The agent only edits files; when the session closes, or has been idle for 30
  minutes, lore commits them under the person's name and lands them on `main`, or keeps them on a side branch
  if they conflict. There is no git remote and no command-line client.
- **Backups to S3**, by lore itself, to a bucket you make with object lock.

## Quick start (the compose stack)

You need Docker and the compose plugin.

```bash
docker compose up -d --build            # server on http://localhost:8480 (LORE_PUBLIC_PORT to change)
docker compose logs orchestrator | grep 'Setup code'
```

The first start prints `Setup code: XXXX-XXXX (open /setup)` in the server's log while no administrator
exists. Open `http://localhost:8480/setup`, enter the code and the first administrator's email address, and
sign in with a provider. **That needs at least one sign-in method in the environment first**: set
`LORE_SIGNIN_METHODS` (a JSON array; see [`deploy/README.md`](deploy/README.md), section 5) before the first
start, with the redirect address `http://localhost:8480/auth/callback` registered at the provider. Without a
provider, the break-glass is `docker compose exec orchestrator lore-admin user create <email> --admin`,
which needs a sign-in method all the same to use the account in a browser.

Then, in the web UI under **Manage**: add people (by email address), create a knowledge base and give people
grants on it, add more sign-in methods, and set up backups under Settings. The API is documented at `/docs`
on the running server.

Sandboxes run under `runc` locally; set `LORE_SANDBOX_RUNTIME=runsc` where gVisor is installed. The
development stack with stand-in providers and a stand-in S3 is described below.

## Connect Claude and other MCP clients

Every signed-in person connects the same way; the server's address is `https://lore.example.com/mcp` (your
server's public address plus `/mcp`).

- **Claude Code**: `claude mcp add --transport http lore https://lore.example.com/mcp`, then `/mcp` in a
  session and choose *Authenticate*. A browser opens: sign in, review what the app would reach (the knowledge
  bases you have a grant on), and approve.
- **claude.ai**: Settings > Connectors > Add custom connector, name it and give the URL
  `https://lore.example.com/mcp`. The server must be reachable from the internet over HTTPS.
- **Any other MCP client** that supports MCP authorization (dynamic client registration and PKCE) works the
  same way; the server publishes its metadata at `/.well-known/oauth-authorization-server`.

The app acts only as you: sessions it opens are attributed to you, and disabling you, removing a grant, or
pressing Disconnect under **Your account > Connected apps** stops it on its next call.

Tools the agent gets: `lore_knowledge_bases` (the ones you may use, with your grant),
`lore_session_create` (always names a knowledge base), `lore_shell` (session_id, command),
`lore_session_list`, `lore_session_close` and `lore_guide`. How lore works is sent as the server's
instructions on connect (also `GET /guide`). The Open Knowledge Format specification that documents follow is
one step away: `lore_guide` with topic `okf`, `GET /guide/okf`, or `/usr/share/lore/OKF-SPEC.md` inside any
session. Nothing is validated and lore does not dictate what a repository contains: a team writes its own
conventions into its repository and agents follow them.

## Machine accounts and tokens

A bot that belongs to nobody (a Slack agent, a script) is a **machine account**: an administrator creates it
under **Manage > People** (or `POST /admin/users/machines`), which shows its first token once, and can mint
more. A token is sent as `Authorization: Bearer <token>` to the HTTP API and `/mcp`; only a hash is kept and
each can be revoked on its own. **People get no tokens**: they sign in. (Tokens issued by a first-version
server keep working and are listed under the person's Connected apps.)

Two other ways in exist for deployments that want them: a **gateway** that passes on each caller's own token
(Manage > Settings > Gateways), and a **login proxy** that names the person in a header
(`LORE_AUTH_TRUSTED_HEADER`, `LORE_AUTH_TRUSTED_PROXIES`). Both are in
[`deploy/README.md`](deploy/README.md) and spec 04. A browser session's requests that change something must
carry the header `X-Lore-Csrf: 1`.

## Repository layout

```
spec/                the design: overview, architecture, session lifecycle, git model, interfaces, knowledge format, web UI
packages/server/     NestJS orchestrator: knowledge bases and grants, sessions, sign-in, MCP authorization, backups, HTTP API, MCP, lore-admin
packages/web/        the web UI (Vue 3, shadcn-vue, Tailwind), built to static files the server serves; Playwright tests in e2e/
sandbox/Dockerfile   the agent's environment (git, ripgrep, jq, python3, coreutils)
seed/                initial contents of a new knowledge base (an OKF bundle root)
vendor/okf/          the vendored OKF specification
openapi.json         the HTTP contract, generated from the server
docker-compose.yml   the stack; the same shape deploys to the VM with LORE_SANDBOX_RUNTIME=runsc
deploy/              VM deployment: cloud-init, server creation, Caddy, backups and restore, upgrade from the first version
dev/                 development stand-ins (two OIDC providers, an S3 with object lock, a gateway) and dev/demo, a second server with fictional data
.claude/skills/      the deploy-lore skill: an agent's guide to a full setup
.devcontainer/       everything a contributor needs; docker-in-docker, stack started on create (admin user `dev`)
data/                created on first run: kb/<slug>.git (bare, one per knowledge base), checkouts/<slug> (read-only checkout of main), lore.db, secret.key, sessions/
```

## Develop and test

Open the repo in VS Code and choose "Reopen in Container": the container has node 22, docker-in-docker and
the tools, installs dependencies, builds, starts the stack and creates an admin `dev`. Or, anywhere with
Docker and node 22:

```bash
npm install && npm run build               # builds the web UI, then the server
npm test                                   # isolated tier: unit and conventions tests, no Docker
dev/up.sh && dev/lore-up.sh                # the stand-ins, then the stack wired to them
npm run test:stack -w packages/server      # stack tier: real sessions, sign-in, S3 and gateway tests
npm run test:e2e                           # Playwright against the running stack
npm run openapi                            # after changing a route or DTO: openapi.json and the web's api-types.ts
```

[`AGENTS.md`](AGENTS.md) has the conventions that are enforced and the things that have already bitten us.
`dev/demo/README.md` describes the demo server.

## Deploy on a VM

See [`deploy/README.md`](deploy/README.md): one Ubuntu server with Docker, gVisor and Caddy, created from
`deploy/cloud-init.yml`, running the published images from `ghcr.io/rasmusgodske/lore-server` and
`lore-sandbox`; the environment; the backup bucket with object lock; restore; the secret key; and upgrading
from the first version. `.claude/skills/deploy-lore/SKILL.md` guides an agent through the whole setup.

A version tag publishes the images (`git tag v0.1.0 && git push origin v0.1.0` runs the tests and pushes both
images to the GitHub Container Registry; see `.github/workflows/release.yml`).

## Browse the knowledge as files

`data/checkouts/<slug>/` is a checkout of a knowledge base's `main` that the server refreshes on boot and
after every landing. Open it in an editor or Obsidian, or grep it, but do not edit it: it is overwritten on the
next landing. Writes go through a session.

```bash
ls data/checkouts/<slug>
git --git-dir=data/kb/<slug>.git log --oneline main
```
