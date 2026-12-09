# Working in this repository

This is the implementation of a shared agent knowledge base: a git-backed store of
markdown that AI agents and people read and write through sandboxed sessions. **The design
lives in `spec/` and is the source of truth.** Read `spec/README.md` first, then the spec
document that covers what you are about to touch. When code and spec disagree, stop and
decide which one is wrong; do not quietly work around it.

## Orientation in five minutes

```
spec/                 design: overview, architecture, session lifecycle, git model, interfaces, knowledge format
packages/server/      NestJS orchestrator. src/modules/<name>/README.md says what each module hides
sandbox/Dockerfile    the agent's environment inside a session (no network)
seed/                 initial contents of a new knowledge base: an OKF bundle root (index.md) and nothing else
openapi.json          the HTTP contract, generated from the server
docker-compose.yml    local stack; the VM uses the same shape with LORE_SANDBOX_RUNTIME=runsc
deploy/               VM deployment: cloud-init, create-server.sh (Hetzner API), backup/restore, deploy/README.md
.devcontainer/        the contributor box: docker-in-docker, stack started on create (admin user `dev`)
data/                 runtime state (gitignored): kb/<slug>.git (bare, one per knowledge base), checkouts/<slug> (read-only checkout of main), lore.db, sessions/
```

`dev/up.sh` starts the stand-ins (two OpenID Connect providers, an S3 server with and without object lock, a gateway proxy); `dev/lore-up.sh` starts the stack with the providers turned on as sign-in methods. Tests that need them skip without them.

lore does not dictate what a knowledge repository contains. The seed is an empty OKF bundle
root; a team's writing conventions live in their own repository under whatever name they choose.
How lore itself works is explained once, in `packages/server/src/modules/guide/guide.ts`, and
served as the MCP instructions, `GET /guide`, and the `lore_guide` tool. The OKF
specification is vendored at `vendor/okf/SPEC.md`; `npm run vendor:okf` in `packages/server`
regenerates the TypeScript copy the server embeds, and the sandbox image copies the file.

## Run, test, regenerate

```bash
docker compose up -d --build                     # stack on localhost:8480 (LORE_PUBLIC_PORT to change); /docs has the API
docker compose exec orchestrator lore-admin user create <name> --admin   # first admin only; afterwards: the /admin routes
docker compose exec orchestrator lore-admin token create <name> <label>
npm install && npm run build

npm test                                         # isolated tier, no Docker: unit + conventions
npm run test:stack -w packages/server            # stack tier against the running compose stack
npm run openapi                                  # after changing any route or DTO: regenerates openapi.json
npm run vendor:okf -w packages/server            # after replacing vendor/okf/SPEC.md
```

The stack tier reads the admin token from `data/.token-dev` (written by the devcontainer's
post-create script) unless `LORE_TEST_ADMIN_TOKEN` is
set. If you change a route or a DTO and do not run `npm run openapi`, `openapi.json` goes
stale; the build does not catch that for you.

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
