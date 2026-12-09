# 00 — Overview

## The problem

A small team's working knowledge lives in people's heads and in systems that have to be
re-queried every time. Support, operations and product work all depend on context that
nothing currently remembers:

- **Recurring questions are answered from zero.** When someone asks "what happens if we
  change this setting?", nobody remembers how that part of the system is actually
  configured. Every question starts over: open the codebase, query the production
  database, find the relevant records, reconstruct the situation.
- **Context does not survive a session.** A Claude Code session that works out how a
  specific integration is configured, decides an approach, and drafts a reply produces
  nothing durable. The next time the question comes up, the same archaeology starts again.
- **Nothing is shared between people.** Work done in one person's local agent session is
  invisible to the others.
- **Internal system knowledge has the same problem.** "How does this feature actually
  work, and what is worth knowing before touching it?" is as valuable to capture as the
  answer to any external question.

Existing agent tooling partly covers this. Claude Code already has codebase access and can
query the production database directly, which works well. What is missing is a durable,
shared place to put what those investigations conclude.

## What this system is

A shared knowledge base that:

1. Stores knowledge as plain markdown files in git repositories, one per knowledge base,
   following the Open Knowledge Format (OKF). One server holds several knowledge bases, and
   each person is granted Read or Read & write on some of them.
2. Is readable and writable by AI agents through sandboxed sessions.
3. Is readable by humans without the agent layer: in the web UI, or as plain files (a read-only
   checkout of each `main` on the server, or any clone of the repository). People write through the same
   sessions their agents use.
4. Records what every agent session did, for audit and for later analysis.
5. Is run from a web UI by its administrators: people and their grants, knowledge bases, how people sign
   in, backups, the activity log (`06-web-ui.md`).

Scope covers both operational knowledge (how a system is configured, how a partner
integration is set up, what was concluded about a recurring question) and internal
knowledge (how features work, what to watch out for, architectural context). Think company
wiki, not ticket tracker.

## Design principles

**The filesystem is the source of truth.** Not a database with a filesystem-shaped
abstraction over it. A directory of markdown files that any tool — `grep`, `cat`, an
editor, Obsidian over SFTP, a script — can operate on without going through this system.
If this system disappears, the knowledge is still fully usable.

**Give agents the tools they already know.** Do not build bespoke `move_file`,
`search_knowledge`, `list_directory` operations. Agents are already fluent in `rg`, `ls`,
`cat`, `sed`, `git`. Expose a sandboxed shell and they get all of it for free, including
composition (pipes, `xargs`, `jq`) that a hand-built tool surface could never match.

**Git is the store and the merge mechanism; the agent never has to touch it.** An agent
edits files in its sandbox and nothing else. When its session ends, lore makes one commit
from the files, in the name of the person the agent acts for, and lands it on `main`: a
fast-forward when `main` has not moved, an automatic merge when it has. If two changes
conflict, nothing is lost: the commit waits on a side branch, and a later session fixes it
with the conflict markers git writes. The model is a contributor whose pull request is
merged for them, and who is called back only when a conflict needs a human or an agent to
decide.

**Enforcement lives where the agent cannot reach it.** Who may read or write which knowledge
base is decided by one access check in the orchestrator, asked on every call. The sandbox has
no network and no credential, so there is nothing for it to push to and nothing to bypass.
There is no allowlist of permitted commands to maintain and no command-approval layer.

**Isolation by boundary, not by inspection.** The sandbox does not judge what the agent
runs. It guarantees that whatever the agent runs cannot reach the host, other sessions, or
anything outside its workspace.

**Everything goes through a session.** Including reads, and including bulk imports, which
arrive as a command's stdin rather than through any side door. Slightly more overhead per
interaction, in exchange for a complete audit trail of what agents accessed and did.

**Self-hosted and portable.** Runs on a VM under our control. No dependency on GitHub,
GitLab, or any SaaS.

**Do not overbuild against the spec.** OKF is young and will change. Keep custom logic
about frontmatter and structure to a minimum so a spec revision does not invalidate the
implementation.

## Goals

- A small team and their agents share one knowledge base with no divergence.
- An agent answering a recurring question finds the accumulated context in one place
  instead of reconstructing it from code and databases.
- Session creation is fast enough not to be noticed. Target under 1.5s, ideally under 500ms
  with a warm pool.
- Deployable as a single container image plus a one-time host setup.
- Full audit trail: every session, every command, who ran it and from where, success and
  failure.
- Every session attributable to a user and to the named token that created it, and every
  commit authored by the person it was made for.
- Access per knowledge base: a person sees only the knowledge bases they were granted, and
  removing a grant or disabling a person stops their agents at once.
- People sign in with **OpenID Connect** (Google, Authentik, Microsoft Entra ID or any provider), and
  only people an administrator added can. Agents connect as the person through the **MCP authorization**
  flow, so no token is copied by hand; bots that belong to nobody use tokens (`04-interfaces.md`).
- A **web UI** for browsing knowledge, sessions and history, and for all administration
  (`06-web-ui.md`).
- **Backups** the server makes itself to an S3 bucket the operator makes undeletable with object lock; the
  server's settings live in one registry that the UI and the environment both edit (`04-interfaces.md`).

## Non-goals

- Multi-tenant isolation between mutually untrusted parties. All sessions are our own
  agents working on our own knowledge.
- Editing knowledge in the web UI. The UI is read-only for knowledge (and has no search or upload):
  agents write, people read. Browsing as plain files, in an editor or Obsidian, over the server's
  checkouts also remains possible.
- Replacing the codebase or production database as sources of truth. This stores
  conclusions and context, not primary data.
- Human review gates before writes land. Agents write directly; mistakes are corrected
  after the fact, and git history makes them recoverable.
- Solving retrieval quality. This is durable storage with git semantics. Search is
  `rg` for now; indexing can be layered on later.

## Rejected alternatives, and why

**A database behind MCP tools.** Would require reimplementing move, search, and multi-file
editing as bespoke tools, and would throw away the main benefit of the format being plain
files. Rejected in favour of a real filesystem.

**SSH access to a shared directory, no session layer.** Simple and gives all shell tools
for free, but some agent environments cannot use SSH, there is no audit trail, and
concurrent writes have no referee. The sandbox-plus-git model keeps the shell benefits and
adds both.

**Plain git worktrees with no container.** Fast (worktree creation is near-instant) but
provides only filesystem separation, not process or resource isolation. A runaway script in
a session could affect the host. Rejected because containers cost roughly a second and
remove the whole class of problem.

**True Docker-in-Docker for the orchestrator.** Gives cleaner isolation of the orchestrator
itself and hides session containers from the host's `docker ps`. Rejected because nesting
gVisor inside an inner Docker daemon is fragile and needs special privileges. The
isolation that matters is around the agent's code, not around the orchestrator.

**Gitea or another full git server.** Gives branch protection rules, pull requests, and a
web UI out of the box. Rejected as heavier than needed: lore needs one operation, landing a
commit, and the UI lore has is for reading, audit and administration, not code hosting.

**Letting the sandbox push over git.** The first design had the agent commit and push to a
server-side hook that enforced branch rules. It worked, but needed a network path from every
sandbox to the orchestrator, a credential per session, and a firewall rule against that path
reaching the host. Committing on close removes all three, and lets the commit carry the
person's identity rather than the session's.

**Building on an existing OKF MCP server** (`fellowgeek/mcp-memory`, `hdean-ssp/okf-mcp`,
`zosmaai/pi-llm-wiki`). All are early, none show meaningful adoption, and none match the
sandbox-and-session model. `zosmaai/pi-llm-wiki` is worth watching as a reference
implementation of OKF-native tooling.

## OPEN questions

- **Bootstrapping.** Seed from existing sources (Slack history, support email, production
  database) or start empty and accumulate? Currently assumed: start empty.
- **Write discipline.** Agents rarely document well unprompted. The instructions that tell
  an agent when and what to write are as important as this infrastructure and are not
  specified here. See `05-knowledge-format.md` for where those instructions live.
- **Retrieval at scale.** `rg` over a few hundred files is fine. Past that, an index is
  needed. Deferred.
