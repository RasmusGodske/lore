# Working in this repository

This is the implementation of a shared agent knowledge base: a git-backed store of
markdown that AI agents and people read and write through sandboxed sessions. **The design
lives in `spec/` and is the source of truth.** Read `spec/README.md` first, then the spec
document that covers what you are about to touch. When code and spec disagree, stop and
decide which one is wrong; do not quietly work around it.

## Orientation in five minutes

```
spec/                 design: overview, architecture, session lifecycle, git model, interfaces, knowledge format, web UI
packages/server/      NestJS orchestrator. src/modules/<name>/README.md says what each module hides
packages/web/         the web UI: Vue 3 + shadcn-vue + Tailwind, built to static files the server serves; e2e/ holds the Playwright tests
sandbox/Dockerfile    the agent's environment inside a session (no network)
seed/                 initial contents of a new knowledge base: an OKF bundle root (index.md) and nothing else
openapi.json          the HTTP contract, generated from the server (packages/web/src/api-types.ts is generated from it)
docker-compose.yml    the stack; the VM uses the same shape with LORE_SANDBOX_RUNTIME=runsc
deploy/               VM deployment: cloud-init, create-server.sh (Hetzner API), deploy/README.md (environment, backup bucket, restore, upgrade)
dev/                  development stand-ins and scripts (see below); dev/demo is a second server with the design's fictional data
.claude/skills/       deploy-lore: an agent's guide to a full deployment
.devcontainer/        the contributor box: docker-in-docker, stack started on create (admin user `dev`)
data/                 runtime state (gitignored): kb/<slug>.git (bare, one per knowledge base), checkouts/<slug> (read-only checkout of main), lore.db, secret.key, sessions/
```

`dev/up.sh` starts the stand-ins (two OpenID Connect providers, an S3 server with and without object lock, a gateway proxy); `dev/lore-up.sh` starts the stack with the providers turned on as sign-in methods. Tests that need them skip without them. `dev/demo/up.sh` builds and fills the demo server (`dev/demo/README.md`). `dev/ensure-v1-fixture.sh` builds the first-version data the upgrade test starts from.

lore does not dictate what a knowledge repository contains. The seed is an empty OKF bundle
root; a team's writing conventions live in their own repository under whatever name they choose.
How lore itself works is explained once, in `packages/server/src/modules/guide/guide.ts`, and
served as the MCP instructions, `GET /guide`, and the `lore_guide` tool. The OKF
specification is vendored at `vendor/okf/SPEC.md`; `npm run vendor:okf` in `packages/server`
regenerates the TypeScript copy the server embeds, and the sandbox image copies the file.

## Run, test, regenerate

```bash
docker compose up -d --build                     # stack on localhost:8480 (LORE_PUBLIC_PORT to change); /docs has the API
docker compose logs orchestrator | grep 'Setup code'   # first start: open /setup with it (needs a sign-in method, see dev/lore-up.sh)
docker compose exec orchestrator lore-admin user create <name> --admin   # break-glass; the devcontainer makes `dev` and its token this way
docker compose exec orchestrator lore-admin token create <name> <label>
npm install && npm run build                     # builds the web UI, then the server

npm test                                         # isolated tier, no Docker: server and web unit + conventions
dev/up.sh && dev/lore-up.sh                      # stand-ins, then the stack wired to them (sign-in, S3 and gateway tests need both)
npm run test:stack -w packages/server            # stack tier against the running stack; first runs dev/ensure-v1-fixture.sh
npm run test:e2e                                 # Playwright (packages/web/e2e) against the running stack and the stand-ins
npm run openapi                                  # after changing any route or DTO: regenerates openapi.json AND packages/web/src/api-types.ts
npm run vendor:okf -w packages/server            # after replacing vendor/okf/SPEC.md
```

The stack tier reads the admin token from `data/.token-dev` (written by the devcontainer's
post-create script) unless `LORE_TEST_ADMIN_TOKEN` is
set. `dev/ensure-v1-fixture.sh` needs the first-version images (`lore-v1-server:test`,
`lore-v1-sandbox:test`) and skips the upgrade test without them. If you change a route or a DTO and
do not run `npm run openapi`, `openapi.json` and the web's types go stale; the build does not catch
that for you (CI diffs `openapi.json`).

## Conventions that are enforced

The code follows the design-principles plugin (`~/.claude/plugins/cache/design-principles/`),
with the NestJS binding written from this repo. The parts a test will fail you on:

- Every module under `packages/server/src/modules/` has a `README.md` (what it hides) and an
  `index.ts` (its only importable surface). Import other modules only as `../<module>`.
- No import cycles between modules. No `common/`, `shared/`, `utils/` directories.
- Nest file naming (`x.controller.ts`, `x.service.ts`, `x.module.ts`, `dto.ts`). Only a module's
  faces carry its name: `SessionsModule`, `SessionsService`, `SessionsController`. Everything
  else is named for what it is (`PushLockService`, `SessionAccessGuard`, `ExecResultDto`).
- Tests sit beside their subject as `*.spec.ts` and declare their cost inside: nothing for the
  isolated tier, `stackTier()` from `test/support/stack.ts` for tests that need the running stack.
  Rules about the codebase go in `packages/server/test/conventions/`.
- Every DTO is built with `zodDto()` from the `api` module, not `createZodDto` directly. It
  carries a workaround: nestjs-zod emits `type: ["string","null"]` for nullable fields and
  @nestjs/swagger turns that into an array schema.
- Errors leave the server as `{ error: { code, message } }` with transport codes 100–104
  (spec 04). A command that ran and exited non-zero is a **successful** call with `exit_code` set.

## Things that bit us, so you don't rediscover them

- **Never move `main` outside the landing step.** Landing (`GitRepoService.commitAndLand`) runs
  under the orchestrator's lock (`PushLockService`), which is what keeps `main` from moving between
  the decision (fast-forward or merge) and the update. The commit is built with the bare
  repository as git dir and the workspace only as work tree, with a private index: the sandbox
  owns the workspace's `.git`, so nothing in it may be read or executed.
- **CommonJS import cycles crash Nest at boot** with `X is not a function` / undefined
  providers. The `api` module imports nothing from other modules for this reason; keep the
  module graph a DAG (the conventions test checks it).
- **A constructor parameter with a default is still injected by Nest.** Read `process.env`
  inside the class, not as a constructor argument.
- **Decorated classes must be imported as values**, never `import type`.
- **Port 8080 was taken on the author's laptop.** The stack publishes on 8480; 8080 stays the
  orchestrator's internal port.
- **`LORE_HOST_DATA_DIR` must be the host path** of `data/`, because sandbox bind mounts are
  created by the host daemon, not by the orchestrator container. Compose sets it from `$PWD`.
  Inside the devcontainer the daemon is docker-in-docker and sees the workspace at the same
  path, so the default just works there.
- **One server's sandboxes are only its own.** Each is labelled with the server's instance
  (`LORE_INSTANCE`, by default made from its data directory) and a server removes only its own
  strays. A **first-version** server does not label them and removes *any* sandbox, so never run one
  beside another server: that is why `dev/ensure-v1-fixture.sh` runs before the stack tests, not
  during them.
- **Page paths belong to the web app.** `/k`, `/my`, `/manage`, `/signin`, `/setup` and `/connect`
  are the UI's pages (`web-app.ts` serves its index for them); the API must not use them. API routes
  that look similar (`/setup/status`, `/setup/code`, `/auth/*`, `/oauth/*`, `/admin/*`, `/me/*`) are
  not under them.
- **Parallel test files share one server and its global settings.** A test that changes a setting,
  a sign-in method, a gateway or the trusted header must put it back, and must never rely on
  another test's state (use your own knowledge base, people and tokens, named uniquely).
- **openapi generation must not need secrets or a data directory.** `node dist/openapi.js` boots the
  application only to read its routes (no `init`, no listening), with an empty environment and no
  `/srv/lore`; a provider that opens the database, reads `LORE_SECRET_KEY` or writes to the data
  directory in its constructor will break it (do that work lazily or in `onModuleInit`) (CI diffs the result against `openapi.json`).
- **A cookie-authenticated request that changes something needs the header `X-Lore-Csrf: 1`**
  (bearer-token requests do not). The web app sends it; tests that act as a browser must too.
- **Sandboxes have no network at all** (`--network none`), so there is nothing to firewall and no
  name to resolve. An agent running on the same machine as Docker can bypass the session with
  `docker cp`; on the VM it cannot. The sanctioned bulk path is stdin, through
  `POST /sessions/{id}/exec/stdin`.
- **Access is decided in one place.** `AccessService` (module `knowledge`) is asked on every call;
  do not cache its answers and do not add a second check elsewhere. A person without a grant is
  told "not found", as for a missing knowledge base. Administrators get no content access from
  the flag alone.
- **Never delete ufw rules by number in a loop.** Rule numbers shift after each deletion; a loop
  that deleted "rule 1 until the bridge rule is gone" removed the SSH, HTTP and HTTPS allows and
  locked the VM out (recovered through the provider's rescue system by setting `ENABLED=no` in
  `/etc/ufw/ufw.conf` on the disk). Delete by specification (`ufw delete deny in on <interface>`)
  or rebuild the whole rule set with `ufw --force reset` followed by the rules in order.
- **The stack tier writes to `main`.** It was once run against the production VM through a tunnel
  and left test documents in the real knowledge base. `stackTier()` now refuses non-local URLs
  unless `LORE_TEST_ALLOW_REMOTE=1`; only set that for a disposable server.
- **`printf` treats a leading `---` as an option.** Frontmatter written from a shell needs
  `printf -- '---\n...'` or a heredoc.
- The **commit audit row is written before the close call returns**, so a log read right after
  `lore_session_close` sees it, and the session's `changes` is already final. Keep it that way.

## Releasing

A release is a tag. Before pushing one, both test tiers must be green: `npm test`, and the stack
tier against the local stack. Chain the steps with `&&`, never `;`, so a chain does not continue
past a failing suite. Published versions cannot be replaced; a bad release is fixed by the next tag.

## Where things are decided

- Product and architecture decisions: `spec/`. Update the spec in the same change as the code.
- Module intent and invariants: the module's `README.md`. The README's promises are the test plan.
- Runtime facts for this machine (ports, tokens, MCP registration): Claude's project memory,
  not the repo.
