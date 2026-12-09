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

**Users** have a name and an admin flag. Only admins create users; the very first admin
and its token are created with `lore-admin` inside the orchestrator container, which talks to
the database directly. A bot that belongs to nobody is a user with no login, only tokens.

**Tokens** belong to a user and carry a label (`claude-code-laptop`, `slack-agent`). Users
mint their own tokens; an admin may also mint one for any user (`POST /users/{id}/tokens`), which is how a new user gets their first token. Every HTTP
API and MCP request carries one as `Authorization: Bearer <token>`; only a hash is stored.

**A trusted identity header** is the second way in, for a deployment that puts lore behind a
login proxy which authenticates the person and names them in a header. Two settings turn it
on, always together: `LORE_AUTH_TRUSTED_HEADER` (the header, e.g. `X-Forwarded-Email`) and
`LORE_AUTH_TRUSTED_PROXIES` (addresses and CIDRs, separated by commas or spaces). The rules:

- A request whose connecting peer is in the list and which carries the header is the user it
  names: the value trimmed and lowercased, which must be a valid user name (letters, digits,
  `.`, `_`, `-`, `@`, `+`, so an e-mail address is one). A user not seen before is created on
  the spot, without the admin flag. To make someone an admin, create them with the flag
  before their first visit, or grant it afterwards with `lore-admin user admin <name>`.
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

It applies to every authenticated route, the HTTP API and MCP alike, and to nothing on the git
route, whose per-session token is unchanged. The mode is only as safe as the network: the proxy
must be the only route to lore, and the trusted list must name the proxy's exact address,
never a range that includes sandboxes (`lore-net`), which can reach the orchestrator.

**Permissions** are the admin flag plus ownership, nothing else. Every token may create
sessions, list and show any session, and read any audit log. Running commands in a session
or closing it is allowed only for its owner — the user behind the token that created it —
or an admin; anyone else gets 403 (transport code 101). Managing users, and other people's
tokens, is admin-only.

A session records which user, which token and which client IP created it. That replaces any
free-text actor field; `purpose` stays free-text. Per-session git tokens are a separate,
narrower credential (see `03-git-model.md`).

## Operations

The surface is deliberately tiny. Everything else the agent needs, it gets from the shell
inside the sandbox.

| Operation | Purpose |
|---|---|
| `session create` | Provision workspace + sandbox. Returns session ID. |
| `session close` | Tear down. Owner or admin. |
| `session list`, `session show` | Sessions and their state. |
| `session log` | Audit log for a session. |
| `exec` | Run a shell command in a session's sandbox, optionally with stdin. Owner or admin. |
| `me`, `token create/list/revoke` | Who am I; my own tokens. HTTP, not MCP. |
| `user create/list/token` | Administration. Admin only; HTTP, not MCP. |

There is no `read_file`, `write_file`, `search`, or `move`. Those are `cat`, a redirect,
`rg`, and `mv`, run through `exec`. Adding them would be reimplementing the shell, worse.

Committing and pushing are also just `exec` — the agent runs `git` itself. There is no
`commit` operation, because git already is one.

## HTTP API

Same operations. Sketch:

```
GET    /me                        -> {user, token, admin}
POST   /sessions                  -> {id, state, branch}
GET    /sessions                  -> [...]
GET    /sessions/{id}             -> {...}
DELETE /sessions/{id}                (owner or admin)
POST   /sessions/{id}/exec        -> {stdout, stderr, exit_code, duration_ms}  (owner or admin)
POST   /sessions/{id}/exec/stdin  -> same; the body is the command's stdin
GET    /sessions/{id}/log         -> JSONL
POST   /tokens, GET /tokens, DELETE /tokens/{id}       own tokens
POST   /users, GET /users, POST /users/{id}/tokens     admin only
GET    /docs, /docs/openapi.json  -> Swagger UI and the OpenAPI document
POST   /mcp                       -> MCP over streamable HTTP (below)
*      /git/{git-token}/knowledge.git/*  -> git smart HTTP, sandboxes only (03-git-model.md)
```

`exec` takes `{command, cwd?, timeout_ms?}`; default 60 s, maximum 10 minutes, returned
output capped at 1 MB. `exec/stdin` is the same operation for bulk input: an
`application/octet-stream` body that becomes the command's stdin, with the command
percent-encoded in the `x-lore-command` header and `x-lore-cwd` / `x-lore-timeout-ms` for the
rest. A command that hits its timeout is a 504; a malformed request is a 400; exec or close
on a session you do not own is a 403. Long-running commands would otherwise need streaming;
a timeout with a clear error is simpler and sufficient. The full contract is the OpenAPI
document at `/docs/openapi.json`, committed as `openapi.json`.

Authentication: bearer token on every request, or a trusted proxy's identity header (see
above), except the git route, which is
authenticated by the git token in its path. No TLS in the first build; do not expose port
8080 beyond the internal network until there is.

## MCP server

Served at `/mcp` over streamable HTTP by the official `@modelcontextprotocol/sdk`, in the
same process as the API. Agents connect directly with a bearer token:

```bash
claude mcp add --transport http lore http://host:8080/mcp \
  --header "Authorization: Bearer <token>"
```

Four tools:

| Tool | Arguments |
|---|---|
| `lore_session_create` | `purpose?` — returns the session ID |
| `lore_session_list` | — |
| `lore_session_close` | `session_id` |
| `lore_shell` | `session_id`, `command`, `cwd?`, `timeout_ms?` |
| `lore_guide` | `topic?` — `lore` (default) returns the guide, `okf` the full OKF specification |

Everything an operator needs and an agent never does lives under `/admin/*`, admin-only:
`status`, `users`, `users/{id}/tokens`. The very first admin is created with `lore-admin` inside the container.

**Sessions are explicit.** An earlier draft folded session creation into first use, one
session per MCP connection, on the grounds that an agent will forget to call create. It was
dropped: one connection may drive several sessions, sessions must be attributable, and a
lazily created session has no purpose. The forgetting risk is real and is
covered by the idle reaper (`02-session-lifecycle.md`): an unclosed session costs one idle
container for at most the idle timeout.

**Name the exec tool for what it is.** Something like `lore_shell` with a description making
clear it is a real shell in a sandboxed checkout of the knowledge base, that `/workspace` is
a git repo, and that landing changes means committing and pushing. The description is where the agent learns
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
| 101 | Authentication failed, or not permitted (not the session's owner) |
| 102 | Session not found or expired |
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
