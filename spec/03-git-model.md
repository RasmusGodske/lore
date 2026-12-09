# 03 — Git model

## Why git is still the store

Git holds the knowledge: history, authorship, the ability to see what changed and undo it.
What changed from the first design is who uses it. The sandbox does not run git against the
repository, and there is no remote for it to push to. An agent only edits files; **lore
turns the edits into one commit when the session ends** and lands it on `main`.

The mental model to hold: **a session is a scratch copy of a knowledge base, and closing it
is an automatic commit by the person the agent acts for.** Merging is lore's job, done
mechanically; when two changes cannot be merged mechanically, nothing is lost and the work
waits on a side branch for someone to resolve it.

This replaces an earlier design in which the agent committed and pushed over git smart HTTP
past a `pre-receive` hook. That put the whole enforcement burden on a hook, needed a
network path from every sandbox to the orchestrator, a credential per session, and a
firewall rule so the path did not become a path to the host. Without a push there is nothing
to enforce at the boundary and nothing to reach: sandboxes run with no network at all
(`01-architecture.md`).

## Repository layout

**One bare repository per knowledge base**, at `<data>/kb/<slug>.git`. These are the permanent
source of truth. They are never mounted into a sandbox. Next to each, the orchestrator keeps
a read-only **checkout of `main`** at `<data>/checkouts/<slug>`, refreshed on boot and after
every landing, so people can read the knowledge as plain files with any tool. It is
overwritten on the next landing and is not a place to write.

A new knowledge base is created with a bare repository whose `main` holds one commit: the
seed (`seed/`, an OKF bundle root).

Branches:

- `main` — the knowledge base. Only lore moves it, by landing.
- `unmerged/<session>` — a commit that could not be merged into `main`, kept until someone
  fixes it (below). Deleted when the fix lands.

There is no `session/<id>` branch in the repository. The name exists only as the local branch
of a session's workspace, which lore never reads back.

## The workspace

At session creation lore clones the knowledge base into `<data>/sessions/<id>/`, which is
bind-mounted into the sandbox as `/workspace`. The clone is on a local branch `session/<id>`,
its `origin` points nowhere reachable, and the sandbox has no network anyway. The agent can
run `git log`, `git diff`, `git blame` to read history. Anything it does to the workspace's
`.git` has no effect, because **nothing in the workspace's `.git` is ever trusted or used**
(next section).

## Closing: building the commit

When a session closes (explicit close, or idle after the setting `sessions.idle_minutes` (`LORE_SESSIONS_IDLE_MINUTES`), default 30;
see `02-session-lifecycle.md`) lore first stops and removes the sandbox, so nothing is writing,
then builds the commit:

1. The bare repository is the git directory, the workspace is **only a work tree**, and the
   index is a private temporary file. No hook, config, attribute or object from the workspace's
   `.git` is read or executed: the sandbox owns that directory, so it is as untrusted as any
   other file the agent wrote.
2. The index is loaded from the session's base commit, then every change in the work tree is
   staged (additions, edits, deletions, renames), and a tree is written.
3. If that tree equals the base commit's tree, nothing changed: no commit, and the session's
   `changes` is `none`.
4. Otherwise one commit is made on the base commit. Its **author and committer are the
   person's email address, as both name and email**, and its message is the session's purpose
   (the first line), or `Session <id>` when there is none. The agent's own commits, if it made
   any, do not matter: only the files do.

A person without an email address on record gets `<name>@lore.invalid`.

Content is never validated: no frontmatter checks, no directory rules, no size limit. OKF is
young, and code that encodes its current shape would be the first thing a revision breaks;
mistakes are fixed after the fact, and history makes them recoverable.

Read-only sessions (a Read grant, or `read_only` requested) never reach this step. If the
person has lost write access, or been disabled, by the time the session closes, the work is
discarded and the audit log records that.

## Landing

Landings run **one at a time per server**, under a lock inside the orchestrator
(`PushLockService`), so `main` cannot move between the decision and the update. The commit is
landed like this:

- **`main` has not moved** since the session opened: `main` is fast-forwarded to the commit.
  `changes` becomes `committed`.
- **`main` has moved**: lore merges the commit with the current `main` in memory
  (`git merge-tree --write-tree`), without touching any working tree. If it merges cleanly, a
  merge commit with both as parents is created and `main` moves to it. Its message is the
  session's, with a note that it was merged. `changes` becomes `committed`.
- **The merge conflicts**: `main` is untouched. The commit is kept on the branch
  `unmerged/<session>`, and the session's `changes` becomes `unmerged` with `unmerged_branch`
  set. The audit log records an `unmerged` event.

After a landing the browsable checkout is refreshed. Integration is merge-only: history is
never rewritten.

Do not move `main` from anywhere but this landing step. It is the one place that knows the
lock is held.

## Fixing an unmerged commit

An unmerged commit is not lost, and it is not a dead end: it is a conflict waiting for
someone to read both sides, which is something a person or an agent does well for prose.

1. Create a session with `branch: unmerged/<session>`. Only the owner of the original session
   or an administrator may, and it needs write access to the knowledge base.
2. lore itself prepares the workspace: the side branch's commit with **the current `main` merged
   into it** (a merge of the two trees, made in memory; the workspace starts at the result, whose
   parents are the branch and that `main`). Where the two disagree, the files carry conflict markers.
   The agent reads both sides, leaves the files as they should be, and does not run git; lore commits.
   Because lore, not the agent, did the merge, a fix can never silently drop what `main` has gained.
3. On close, lore builds the fix commit like any other: one parent, the commit the workspace
   started from, and landing merges it with `main` as it is now. If `main` moved again in the
   meantime on the same lines, the new commit waits on `unmerged/<fix session>`.
4. When the fix lands on `main`, lore **deletes the side branch** and sets the original
   session's `changes` to `fixed`.

## Session `changes`

| Value | Meaning |
|---|---|
| `open` | The session is still running. |
| `committed` | Its changes were committed and landed on `main` (`commit` is the sha). |
| `none` | Nothing to land: no change, a read-only session, or the person lost write access. |
| `unmerged` | The commit conflicts with `main`; it is on `unmerged_branch`. |
| `fixed` | Was `unmerged`; a fix session has landed it. |
| `failed` | Building or landing the commit threw. The session is marked failed and its workspace is kept for 24 hours for an operator to inspect. |

## Who may read what

A sandbox holds a copy of one knowledge base's `main` (or the side branch it was asked to
fix) and nothing else: no other branch, no other session's work, no other knowledge base.
Access is decided before the clone, by the knowledge base's grants (`04-interfaces.md`).
There is no general git remote to restrict, because there is none.

## Backups and the bare repositories

The bare repositories are ordinary git repositories and can be cloned, mirrored or copied
while the server runs. Landing is an atomic ref update, so a copy taken at any moment holds a
consistent `main`. The server backs them up itself, one git bundle per knowledge base with all its
branches, inside its S3 backups (`04-interfaces.md`, "Backups").
