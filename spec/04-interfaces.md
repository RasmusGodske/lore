# 04 — Interfaces

## One core, two skins

The same small set of operations is exposed two ways, because different callers can do
different things:

- **MCP** — agents that speak it natively (Claude Code, Cursor, and most others). The
  common case: agents connect over remote MCP (streamable HTTP) with a bearer token.
- **HTTP API** — anything programmatic, and any environment that cannot do MCP. This is
  what makes the system usable from a Slack agent, a webhook handler, or a script.
What a caller may do is decided by its token, not by which routes exist. These are not two
systems. Build the operations once as a library; the HTTP API and the MCP endpoint are two
routes on the same process over it.

```
                        ┌──────────────┐   ┌─────────┐
                        │   HTTP API   │   │   MCP   │   two routes,
                        └──────┬───────┘   └────┬────┘   one process
                               └────────┬───────┘
                                 ┌──────▼───────┐
                                 │ core library │
                                 └──────┬───────┘
                          ┌─────────────▼────────────┐
                          │ dockerode · git · SQLite │
                          └──────────────────────────┘
```

## Identity and auth

**Users** have a name, an admin flag, an optional email address (the identity their commits carry), a kind (`person` or `machine`, the latter for a bot that belongs to nobody) and a disabled time. A disabled user is refused everywhere: their tokens and the proxy header stop working at once. Only admins add people (by email) and create machine accounts; the very first administrator is set up
through the web UI with the one-time setup code (see "Signing in"), and `lore-admin` inside the container is the
break-glass if the last one is lost. A bot that belongs to nobody is a machine account: no sign-in, only tokens.

**Tokens** belong to a **machine account** and carry a label (`nightly-report`, `slack-agent`); people get none: they sign in
(browser) or connect apps by signing in (MCP). An administrator creates a machine account and its first token (`POST /admin/users/machines`)
and may mint more (`POST /admin/users/{id}/tokens`); the plaintext is shown once, only a hash is stored. A call carries one as
`Authorization: Bearer <token>`. Tokens issued by the first version to people keep working until disconnected.

**A gateway that passes on each caller's own token** is the main way in for a deployment that
puts an MCP gateway or login proxy in front of lore (see "Gateways" below).

**A trusted identity header** is the other way in, for private networks only, set in the
environment and never in the web UI: a login proxy authenticates the person and names them in a header. Two settings turn it
on, always together: `LORE_AUTH_TRUSTED_HEADER` (the header, e.g. `X-Forwarded-Email`) and
`LORE_AUTH_TRUSTED_PROXIES` (addresses and CIDRs, separated by commas or spaces). The rules:

- A request whose connecting peer is in the list and which carries the header is the person it
  names: the value trimmed and lowercased, which must be the email address of someone on the
  People list. **Nobody is created by the header**: an address that has not been added, a machine
  account's name, or a disabled person is refused with 401.
- The same header from any other peer is refused with 401 (code 101), even if a valid bearer
  token comes with it. It is never trusted and never ignored, so a misconfigured proxy list
  shows up at once instead of quietly falling back.
- Without the header (or with it empty), the bearer token decides, from anywhere.
- With the header from a trusted proxy *and* a lore token (`lore_` and 48 hex digits) beside it,
  the token decides, so an agent whose requests pass through the proxy keeps its own token's
  attribution, and a revoked token is still a 401 rather than a fallback to the header. A bearer
  value that is not a lore token, such as the proxy's own credential passed through, is ignored.
- The peer is the address of the TCP connection, never `X-Forwarded-For`. That header still
  supplies the client IP recorded in the audit log.
- The person acts through a **proxy credential**: a token row labelled `proxy`, one per user,
  created with them, with no plaintext and a hash no secret can produce. The audit log
  therefore attributes sessions and commands to user and token exactly as for a bearer token.
  Revoking that credential refuses the user through the proxy (`lore-admin token restore <id>`
  lifts it); access itself is the proxy's business.

It applies to every authenticated route, the HTTP API and MCP alike. The mode is only as safe
as the network: the proxy must be the only route to lore, and the trusted list must name the
proxy's exact address, never a range.

**Knowledge bases and grants.** One server holds several knowledge bases, each with a name, a
slug (lowercase letters, digits and `-`, fixed once made), a markdown description of what it
holds, and an archived flag. An administrator creates, edits, archives and deletes them;
**delete is allowed only when archived, and only with the slug typed exactly**, and removes
the repository for good (backups already taken are not touched). The administrator who
creates one is given Read & write on it.

Access is a **grant per person per knowledge base**: *Read*, or *Read & write*. An
administrator sets and removes them (`PUT` and `DELETE /knowledge-bases/{slug}/grants/{userId}`).

- **One chokepoint decides.** `AccessService` is the only place that turns a person and a
  knowledge base into a decision, and every call that reads or writes knowledge asks it, every
  time, with nothing cached. Removing a grant, or disabling the person, therefore stops every
  app acting as them on the next call, with no token to hunt down. A session already open
  keeps its sandbox, but its changes are discarded at close if the person no longer has write
  access (`02-session-lifecycle.md`).
- **A person without a grant gets "not found"**, exactly as for a slug that does not exist
  (transport code 102), so the existence of a knowledge base is not revealed. A person with
  Read who asks for more than Read gets 403 (code 101).
- **Being an administrator gives no access to content by itself.** An administrator manages
  knowledge bases, grants and users, and sees every knowledge base in the HTTP list (with a null
  grant where they have none; the MCP tool lists only those they hold a grant on); to read or write one they give themselves a grant.
- A Read grant gives sessions that read but never commit.

**Sessions** are visible to their owner (the user behind the token that created them) and to
administrators, and to nobody else; the same holds for a session's audit log. Running commands
in a session is allowed only for its **owner** (an administrator never types into someone else's session, which would
act as them); closing it is allowed for its owner or an administrator; anyone else gets "not found" for show and log, and 403 for
exec and close. What a session printed (`/sessions/<id>/log`, an event's output) is the knowledge base's content, so an administrator
can read it only with a grant on that knowledge base of their own. Every command re-checks the owner's access: when
the grant goes or the knowledge base is archived, the session ends at the next command (its work is discarded, as at close). Fixing someone else's side branch
(`03-git-model.md`) is allowed for the owner of the session it came from, or an administrator,
and needs write access. Managing users, and other people's tokens, is admin-only.

A session records which user, which token and which client IP created it. That replaces any
free-text actor field; `purpose` stays free-text, and becomes the commit message.

## Operations

The surface is deliberately tiny. Everything else the agent needs, it gets from the shell
inside the sandbox.

| Operation | Purpose |
|---|---|
| `knowledge bases` | The ones this person can reach, with name, slug, description and grant. |
| `session create` | Provision workspace + sandbox in a named knowledge base. Returns session ID. |
| `session close` | Stop the sandbox, commit and land the changes. Owner or admin. |
| `session list`, `session show` | Sessions and their state, and what became of their changes. Owner or admin. |
| `session log` | Audit log for a session. Owner or admin. |
| `exec` | Run a shell command in a session's sandbox, optionally with stdin. Owner or admin. |
| `me`, `token create/list/revoke` | Who am I; my own tokens. HTTP, not MCP. |
| `user create/list/token` | Administration. Admin only; HTTP, not MCP. |
| `knowledge base create/update/archive/delete`, `grant set/remove` | Administration. Admin only; HTTP, not MCP. |

There is no `read_file`, `write_file`, `search`, or `move`. Those are `cat`, a redirect,
`rg`, and `mv`, run through `exec`. Adding them would be reimplementing the shell, worse.

There is no `commit` or `push` operation either, and the agent does not need one: lore commits
the workspace's files when the session closes (`03-git-model.md`).

## HTTP API

Same operations. Sketch:

```
GET    /me                        -> {user, token, admin}
GET    /knowledge-bases           -> the ones you can reach, with your grant
POST   /sessions                  -> {id, state, knowledge_base, ...}  body: {knowledge_base, purpose?, read_only?, branch?}
GET    /sessions                  -> [...]   your own; an admin sees everyone's
GET    /sessions/{id}             -> {...}   (owner or admin)
DELETE /sessions/{id}                (owner or admin) commits and lands the changes
POST   /sessions/{id}/exec        -> {stdout, stderr, exit_code, duration_ms}  (owner or admin)
POST   /sessions/{id}/exec/stdin  -> same; the body is the command's stdin
GET    /sessions/{id}/log         -> JSONL   (owner or admin)
POST   /tokens, GET /tokens, DELETE /tokens/{id}       own tokens
POST   /users, GET /users, POST /users/{id}/tokens     admin only
POST   /knowledge-bases, PATCH /knowledge-bases/{slug}      admin only
POST   /knowledge-bases/{slug}/archive, .../unarchive       admin only
DELETE /knowledge-bases/{slug}?confirm={slug}               admin only, archived only
GET    /knowledge-bases/{slug}/grants                       admin only
PUT, DELETE /knowledge-bases/{slug}/grants/{userId}         admin only
GET    /docs, /docs/openapi.json  -> Swagger UI and the OpenAPI document
POST   /mcp                       -> MCP over streamable HTTP (below)
```

`exec` takes `{command, cwd?, timeout_ms?}`; default 60 s, maximum 10 minutes, returned
output capped at 1 MB. `exec/stdin` is the same operation for bulk input: an
`application/octet-stream` body that becomes the command's stdin, with the command
percent-encoded in the `x-lore-command` header and `x-lore-cwd` / `x-lore-timeout-ms` for the
rest. A command that hits its timeout is a 504; a malformed request is a 400; exec or close
on a session you do not own is a 403; a knowledge base you have no grant on is a 404. Long-running commands would otherwise need streaming;
a timeout with a clear error is simpler and sufficient. The full contract is the OpenAPI
document at `/docs/openapi.json`, committed as `openapi.json`.

Authentication: bearer token on every request, or a trusted proxy's identity header (see
above). lore speaks plain HTTP on its port; a deployment puts a TLS-terminating proxy (Caddy, in the deployment guide) in front
and sets the public address (`server.public_url`); never expose the port itself.

## MCP server

Served at `/mcp` over streamable HTTP by the official `@modelcontextprotocol/sdk`, in the
same process as the API. Agents connect directly with a bearer token:

```bash
claude mcp add --transport http lore http://host:8080/mcp \
  --header "Authorization: Bearer <token>"
```

Six tools:

| Tool | Arguments |
|---|---|
| `lore_knowledge_bases` | — lists the knowledge bases this person can reach: name, slug, markdown description, grant |
| `lore_session_create` | `knowledge_base` (slug, required), `purpose?`, `read_only?`, `branch?` — returns the session ID |
| `lore_session_list` | — |
| `lore_session_close` | `session_id` |
| `lore_shell` | `session_id`, `command`, `cwd?`, `timeout_ms?` |
| `lore_guide` | `topic?` — `lore` (default) returns the guide, `okf` the full OKF specification |

Everything an operator needs and an agent never does lives under `/admin/*`, admin-only:
`status`, `users`, `users/{id}/tokens`; knowledge bases and their grants are under `/knowledge-bases`, also admin-only to change. The first administrator is set up through the web UI with the setup code.

**Sessions are explicit.** An earlier draft folded session creation into first use, one
session per MCP connection, on the grounds that an agent will forget to call create. It was
dropped: one connection may drive several sessions, sessions must be attributable, and a
lazily created session has no purpose. The forgetting risk is real and is
covered by the idle reaper (`02-session-lifecycle.md`): an unclosed session costs one idle
container for at most the idle timeout.

**Name the exec tool for what it is.** Something like `lore_shell` with a description making
clear it is a real shell in a sandboxed checkout of the knowledge base, that `/workspace` is
a copy of the knowledge base with no network, and that changes land when the session is closed, so the agent must not commit or push. The description is where the agent learns
the workflow.

Alongside the tools, ship the working instructions — what to write, when, where things go —
as documented in `05-knowledge-format.md`. Those matter more than the tool surface.

### The guide

How lore works is written once, in the server, and served three ways: as the MCP server's
initialize instructions, through the `lore_guide` tool, and at `GET /guide` as markdown. It covers the mechanism only, plus a short section on the format. The full OKF
specification is vendored and equally reachable: `lore_guide` with topic `okf`, and `GET /guide/okf`, and `/usr/share/lore/OKF-SPEC.md` inside every sandbox. Nothing requires an
agent to read it; the intent is that a team reads once, writes its own conventions into its
repository, and agents follow those from then on. Conventions about content are the knowledge
repository's own (spec 05).

## Errors: two vocabularies

An agent must be able to tell "the command I ran failed" from "the system running my
commands failed", because the correct response differs completely. A missing file means try
a different path. A dead connection means retry or escalate; trying different paths will
never help.

### Command failures pass through untouched

If the shell command itself fails, return its exit code and stderr verbatim.

```
{"stdout": "", "stderr": "cat: topics/nightly-import/nope.md: No such file or directory", "exit_code": 1, ...}
```

Do not wrap, reformat, or annotate. The agent already knows what this means.

### Transport failures are distinctly marked

If the request never reached the sandbox — orchestrator unreachable, session gone, auth
rejected, timeout — that is a different class, and gets a reserved code in a structured
error, `{ error: { code, message } }`.

| Code | Meaning |
|---|---|
| 100 | Connection error — could not reach the orchestrator |
| 101 | Authentication failed, or not permitted (not the session's owner; Read where Read & write is needed) |
| 102 | Session or knowledge base not found or expired; also what a person without a grant is told |
| 103 | Timeout — including a command that hit its timeout inside the sandbox |
| 104 | Bad request — malformed call |

Command exit codes sit below this range in practice, but nothing stops some program from
returning 100 legitimately; that is why a command's exit code travels in `exit_code` of a
successful call, and a transport failure travels as an error, never as an exit code.

### HTTP equivalents

Transport failures are HTTP errors with a structured body: 401 and 403 for code 101, 404
for 102, 504 for 103, 400 for 104, any other 5xx for 100. A command that ran and exited non-zero is
HTTP **200** with `exit_code` set — the API call succeeded; the command inside it did not.
Conflating those is the same mistake in a different shape.

## Settings

Every setting lore has (backups, session idle time, activity retention, allowed email domains,
the public address) is listed once in the server's registry and can be read and saved by an
administrator, in the web UI or at `GET`/`PUT /admin/settings`.

- A value is, in order: the environment variable `LORE_<KEY>` (the key upper-cased, dots as
  underscores: `backups.bucket` is `LORE_BACKUPS_BUCKET`), what an administrator saved, the
  default. An environment value **wins and locks** the setting: it is shown as locked with the
  variable's name, and saving it is refused.
- A **secret** (the S3 secret key, later the client secrets of sign-in methods) is encrypted at rest
  with AES-256-GCM, never returned by any route, never logged; a view only says whether one is
  saved. A new value replaces it.
- The encryption key is `LORE_SECRET_KEY` or, if unset, a random file `secret.key` that lore
  creates in the data directory. **It is never part of a backup**: keep it, or `LORE_SECRET_KEY`,
  somewhere else. A restore without it comes up with the saved secrets marked `needs_reentry`;
  the server runs, and an administrator enters them again.
- Saving is all or nothing; values are validated.

## Signing in

People sign in with a browser through **OpenID Connect**; machine accounts use tokens and never see
this. Nothing is created by signing in: **only people an administrator added** (an email address
on the People list) can sign in, whatever the provider says about them. The attempt of anyone
else, a disabled person, or an address outside the allowed email domains is refused and recorded
(address, method, client IP, reason); the person sees only that their address has not been added.

- **Methods.** Google, Authentik, Microsoft Entra ID, or any other OpenID Connect provider, each
  with an issuer address, a client id and a client secret (sealed at rest, never shown again).
  Methods are saved by an administrator (`/admin/signin-methods`, off until turned on) or set in
  the environment as `LORE_SIGNIN_METHODS`, a JSON array of `{id, kind, name, issuer, client_id,
  client_secret, internal_address?}`; those are on, shown locked, and cannot be edited. An
  `internal_address` is where *this server* reaches the provider when that differs from the issuer
  address people use (private networks, development).
- **The flow.** `GET /auth/start/<method>` sends the browser to the provider (authorization code
  with PKCE S256, a state and a nonce); `GET /auth/callback` receives it. The state is single-use
  and expires in ten minutes. The ID token's signature (from the provider's published keys),
  issuer, audience, expiry and nonce are verified; the address must be present and not marked
  unverified. The redirect address is `<public address>/auth/callback`, where the public address is
  the `server.public_url` setting, or else what the request says.
- **The result** is a browser session: an opaque cookie `lore_session` (HttpOnly, SameSite=Lax,
  Secure over https), stored only as a hash, valid a week. Every request with it is checked
  against the person's current state, so disabling someone ends it at once. A request made with a
  cookie that changes something must carry `X-Lore-Csrf: 1`, which a page on another site cannot
  send. After signing in the browser goes back to a path on this server it asked for, never
  elsewhere.
- **Test and wizard.** `POST /admin/signin-methods/check` reads a provider's discovery document;
  `GET /admin/signin-methods/<id>/test` runs a sign-in that saves nothing and does not need the
  person to be on the list. Each method reports its last successful sign-in.
- **First start.** While the server has no administrator it prints `Setup code: XXXX-XXXX` to its
  log (a new code every boot until used). `POST /setup/code` takes it (constant-time comparison;
  five wrong tries lock it for a minute) and `GET /auth/start/<method>?setup=1&email=...` signs the
  first administrator in with one of the methods set in the environment. Setup finishes only when
  the provider confirms the very address typed; otherwise nothing is saved. Afterwards the code
  and the setup routes are gone (404). The break-glass for an installation that lost its last
  administrator is `lore-admin user create <email> --admin` (or `user admin <email>`) inside the
  server's container, followed by signing in.
- **People.** `/admin/users`: add a person by email (`POST`), make or unmake an administrator,
  disable or enable, add or change an email (`PATCH`; the last administrator cannot be removed or
  disabled). A person migrated from an older version without an email address is kept and shown as
  needing one. Machine accounts: `POST /admin/users/machines` creates one and its first token,
  shown once and stored as a hash; an administrator can mint more for it. **People get no tokens**:
  `POST /tokens` and `POST /admin/users/<id>/tokens` refuse a person (tokens already issued by an
  older version keep working).

## Connecting apps (MCP authorization)

claude.ai, Claude Code and any other MCP client connect **as a person**, by the MCP authorization
specification: lore is its own authorization server, and the person signs in with any method that
is on and approves on a consent screen. No token is copied by hand.

1. A call to `/mcp` without credentials is `401` with `WWW-Authenticate: Bearer
   resource_metadata="<address>/.well-known/oauth-protected-resource"`. That document names this
   server as the authorization server; `/.well-known/oauth-authorization-server` lists the
   endpoints: `/oauth/register` (dynamic client registration), `/oauth/authorize`, `/oauth/token`,
   `/oauth/revoke`. Only public clients (no client secret) and **PKCE S256** are supported.
2. A client registers its name and redirect addresses (https, a loopback address over http, or an
   app's own scheme; no fragment). `/oauth/authorize` first checks the client and the exact
   redirect address (an error page, never a bounce, if they do not match), then sends a person who
   is not signed in to `/signin?return=...` and a signed-in one to `/connect?request=<id>`.
3. The consent screen reads `GET /oauth/requests/<id>` (the app's own name, where it returns to,
   who it would act as, and what that person can reach: the knowledge bases with their grants)
   and answers with `POST /oauth/requests/<id>/decision`, whose reply says where to send the
   browser: back to the app with a one-use code (five minutes) or with `access_denied`. Only a
   person signed in with a browser can approve; machine accounts cannot connect apps.
4. `/oauth/token` trades the code for an opaque access token (`lorea_...`, an hour) and a refresh
   token (`lorer_...`, thirty days, **rotated on every use**). A code or a refresh token presented
   twice means a copy was stolen, so the whole connection is revoked. Tokens are stored as hashes.
5. **An app acts only as its person.** Its token resolves to a connection and the connection to
   the person, whose state and grants are read on every call; disabling the person, removing a
   grant, or pressing Disconnect stops the app at once. Sessions it opens are attributed to the
   person, labelled with the app's name. `GET /me/apps` and `DELETE /me/apps/<id>` are the
   person's Connected apps; an administrator has the same for any person under
   `/admin/users/<id>/apps`.

## Gateways

A gateway in front of lore (an MCP gateway, an authenticating proxy) can leave authentication to
lore: it **passes on the caller's own token unchanged** as `Authorization: Bearer <token>`. An
administrator adds the gateway in Settings (`/admin/gateways`): a name, the **issuer address** of
the identity provider whose tokens it passes on, the **audience** those tokens are issued for, and
which token field holds the person's **email** (default `email`). "Check issuer" reads the
issuer's discovery document and signing keys.

lore then checks the token itself on every request: the **signature** (against the issuer's
published keys, found through its discovery document), the **issuer**, the **audience** and the
**expiry**. It reads the email from the named field and finds that person on the People list; they
must be a person, not disabled. Everything after that is as for any person: their current grants
decide. Anything else is refused with a plain 401 that does not say which check failed (the
reason goes to the server's log). There is **no shared gateway key**: a gateway cannot make lore
believe something the provider did not sign, and cannot speak for someone who is not on the list.

Disabling a gateway, removing a person, or removing a grant takes effect on the next call. A token
that looks like a JWT but matches no gateway's issuer is refused.

## Backups

lore backs itself up to **any S3 bucket** (Scaleway, AWS, anything that speaks the S3 API); there is
no git remote to sync to. The settings (`backups.*`, in the UI or as `LORE_BACKUPS_*`) are the
endpoint, region, bucket, key prefix, access key id and secret access key, how often (default every
hour) and how long to keep backups (default 90 days).

- **What a backup is**: one `lore-backup-<time>.tar.gz` holding a consistent snapshot of the database,
  a git bundle of every knowledge base with all its branches (side branches included), and a manifest.
  Workspaces of open sessions are scratch and are not included.
- **The secret key is never in a backup.** The database holds saved secrets (the S3 secret key, sign-in
  client secrets) only *encrypted*, with `LORE_SECRET_KEY` or the `secret.key` file in the data
  directory. **Keep that key somewhere else** (a password manager, the deployment's secret store). A
  restore without it brings everything back, and the secrets show as "needs re-entering": the server
  runs, and an administrator types them again.
- **Undeletable is the bucket's job.** Turn on object lock in compliance mode when the bucket is made
  (the deployment guide has the steps). lore **reads** the lock (`GetObjectLockConfiguration`) and warns
  on the Settings page when it is off or has no default retention; it never sets or changes it. On a
  bucket with object lock, each backup is written with a retention to the same horizon as "Keep backups
  for", and lore never deletes anything younger than that.
- **Retention is lore's job too.** After each backup lore removes backups older than the setting. On a
  locked bucket the lock refuses early deletes; that is logged, not an error. A lifecycle rule on the
  bucket is still worth having as a safety net.
- **Does it work?** `GET /admin/backups` says: the last backup, the last failure, and the lock.
  `POST /admin/backups/test` ("Test connection") writes, reads and removes a small file. A failed
  backup is recorded in the activity log and retried at most every ten minutes.
- **Restoring** is `lore-admin backup restore <file or key>` inside the server's container, with the
  server stopped and `LORE_DATA_DIR` empty (`--force` replaces an existing database). It rebuilds the
  database and each knowledge base's repository from its bundle, verifying `main` against the
  manifest; the browsable checkouts are rebuilt when the server starts. `lore-admin backup list`
  shows what is in the bucket. A knowledge base whose repository is missing is never made up at
  boot: the server says so in its log and leaves it.
- **Several servers on one Docker daemon** (a staging copy beside a real one) are safe: each labels its sandboxes with
  an instance name (`LORE_INSTANCE`, by default made from its data directory) and only ever removes its own strays.
  (A server of the first version does not label them and removes any, so never start one beside a running server.)

## What the administration pages read

- **Sessions a page at a time**: `GET /sessions/search` (newest first; filters: `state` open or closed, `kb`,
  `changes`, `from`, `to`, `page`, `per_page`). Everyone gets their own; an administrator may pass
  `scope=all` and filter by `person`. A session shows what became of its changes: `committed`, `none`,
  `unmerged` (kept on a side branch, with the branch) or `fixed`.
- **One session's events**: `GET /sessions/<id>/events` (newest first, paginated; each command with its exit code
  and time) and `GET /sessions/<id>/events/<event>/output` (what that command printed, the first
  part of it). Owner or administrator only; anyone else gets "not found".
- **The activity log**: `GET /admin/activity` (administrators): sign-ins (refused ones too, with the address and
  the reason), sessions opened and closed (by the agent, or after being idle), every command in full,
  commits, commits kept on a side branch, backups and their failures; filters kind (everything, sign-ins,
  sessions, commits, backups), person, knowledge base and date; paginated, newest first. Kept for the
  `activity.retention_days` setting (default a year).
- **People**: `GET /admin/users` and `/admin/users/<id>` carry the person's last successful sign-in and its method.

## Facing the internet

What a deployment that is reachable from anywhere can rely on, each with a test.

- **The client's address** is the connecting peer, or, when that peer is a proxy lore is told to trust (`LORE_TRUST_PROXY`:
  an address list for Express; `none` for nobody; by default private addresses, a proxy on the same host or network), the address that
  proxy saw. Never an `X-Forwarded-For` taken from just anyone. It is what the audit trail, the sign-in log and every limit below use.
- **The public address** comes from `server.public_url` (`LORE_SERVER_PUBLIC_URL`) and nowhere else. Without it only a loopback host
  is answered (sign-in, OAuth metadata, consent): a request must not decide where people are sent. A public address must be `https`
  (plain `http` is for localhost only). Over https the session cookie is `__Host-lore_session` (`Secure`, `HttpOnly`, `SameSite=Lax`,
  `Path=/`), the server sends `Strict-Transport-Security`, and **every** response says `Cache-Control: no-store`.
- **Rate limits**, per client address (an IPv6 client counts as its whole /64), in memory: sign-in start and callback 30 a minute; OAuth
  registration 10 an hour, authorize 60 and token/revoke 60 a minute; the setup code 5 wrong a minute per address and 30 from everywhere
  together (so one client cannot keep first start from finishing); a person asking for session ids that are not theirs 30 a minute. The
  answer is `429`. `LORE_RATE_LIMIT_SCALE` multiplies all of them (a test stack sets it up). The maps behind sign-in attempts, consent
  requests and the limiter itself are capped (the oldest goes) so a flood cannot grow memory.
- **Bad credentials are counted, not what protects them.** A request that presents a credential that is wrong (a machine token, app token,
  cookie or gateway token) counts against its address, and past thirty a minute the *wrong* ones are answered `429` instead of `401`. A
  right credential is never refused because of that count (an office or a gateway shares one address). So the count slows and records
  noise and saves some work; it does **not** make guessing harder. What protects a token is its size (192 random bits) and that it is only
  kept as a hash; the setup code, which is short, is the one secret that is guarded by a real lock-out (above).
- **App registration** is open by design (that is how MCP clients connect), so it is contained: apps never approved by anyone are forgotten
  after a day; the consent screen says the app registered itself on a date, that lore did not verify who it is, and shows the **whole**
  address the code will be sent to; an administrator can turn registration off (`oauth.registration_enabled`).
- **An app's token is not the person's.** An app connected as a person acts as them but never as an administrator, and reaches only
  `/mcp`, the sessions routes, the knowledge base reading routes and `/me`; every other route answers 403 whoever the person is.
- **CSRF**: every route that changes anything refuses a cookie without `X-Lore-Csrf: 1`; routes that do not use the cookie (the OAuth
  token, registration and revocation endpoints, the setup code) never hand out a session. Both are checked over every route in the API description.
- **Nobody reaches anything without access**: with no credentials every route but the public ones answers 401; a person without a grant is
  told "not found" for every knowledge base route; another person's session does not exist for them (exec and close included).
- **Email is the identity**, so the provider must say it is verified (absence counts as not verified unless the method or gateway is told
  to trust that provider), and the provider's own id for the person is remembered at their first sign-in: the same address with another id is
  refused until an administrator resets it (`POST /admin/signin-methods/identities/<user>/reset`).
- **A session may not outgrow its disk**: a commit over `LORE_MAX_COMMIT_MB` (default 200) is refused; a nested repository or a symbolic
  link that is absolute or climbs out of the knowledge base is left out of every commit.

## What an administrator can and cannot see

Being an administrator manages people, knowledge bases, grants, settings and backups; it is not a key to the content.

- **Without a grant** an administrator cannot read a knowledge base's files, cannot type into anyone's session, and cannot read what a
  session printed (`/sessions/<id>/log`, an event's output): all of that is the knowledge base's content.
- **They do see**, as the activity log is for them by design (decision 5), that sessions exist and whose they are, and **each
  command a session ran, in full**. Agents write files with commands, so a command can carry content; an installation that cannot accept that
  should not make someone an administrator. They can also give themselves a grant, after which they read like anyone with it; the grant is
  there for everyone to see on the knowledge base's access list and on their own account page.
- A session closed by an administrator is committed as its owner (the work is the owner's); the activity log names who closed it.
