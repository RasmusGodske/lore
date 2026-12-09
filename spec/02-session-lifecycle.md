# 02 — Session lifecycle

## Why everything is a session

Reads could technically bypass sessions, since concurrent reads cannot conflict. They do
not, for one reason: **audit**. If only some interactions create sessions, there is no
complete record of what agents accessed. Forcing every interaction through a session buys a
full picture of what was read, searched, written, and what failed, at the cost of a second
of setup.

That record is also intended to be useful later. Pointing an agent at accumulated session
logs and asking "how should we reorganise this knowledge base?" surfaces things like paths
that get guessed at repeatedly but never exist, or searches that consistently come back
empty. The knowledge base tells you how to restructure itself.

## States

```
  created ──► active ──► closed     (explicit close, changes committed or kept aside)
                 │
                 ├──► expired  (idle timeout, closed by the reaper the same way)
                 └──► failed   (sandbox died, creation or committing failed)
```

Separately, every session has a `changes` value saying what became of its work: `open` while it
runs, then `committed`, `none`, `unmerged`, `fixed` or `failed` (`03-git-model.md`).

## Creating a session

The request carries a credential, which identifies the person and, where there is one, the token
or connected app behind the call (see `04-interfaces.md`), the **slug of the knowledge base** to work in (required),
and an optional free-text `purpose`, one line, which becomes the commit message. Optionally
`read_only` and `branch` (a side branch to fix). All of it goes into the session record and the
audit log.

The orchestrator:

1. **Checks access.** The person needs at least a Read grant on the knowledge base; without one
   the answer is "not found", as for a slug that does not exist. An archived knowledge base
   cannot be opened. A Read grant, or `read_only`, makes the session read-only.
2. **Generates a session ID.** Short, URL-safe, e.g. `k7m2xq`.
3. **Prepares the workspace** at `<data>/sessions/<id>/` with a local `git clone` of the
   knowledge base's bare repository (`main`, or the side branch when `branch` is given), on a
   local branch `session/<id>`. Its `origin` points nowhere reachable. The workspace is handed
   to the sandbox's user (uid 1000).
4. **Starts the sandbox container** with the workspace bind-mounted at `/workspace`, no
   network, and `LORE_SESSION_ID` set.
5. **Inserts the session row** into `lore.db`, including the client IP the request came from,
   the commit the workspace started from (`base_commit`), and records a `create` audit event.
6. **Returns the session ID.**

The agent now has an ordinary checkout at `/workspace`. It does not need to know it is
a branch of anything, or that a sandbox exists, and it never needs to run `git` to save.

## Running commands

Every command the agent issues goes through one operation: execute a shell command in the
session's sandbox, scoped to `/workspace`.

Input: session ID, command string, optional working directory relative to `/workspace`,
optional timeout (default 60 s, maximum 10 minutes), optional stdin.
Output: stdout, stderr, exit code, duration. Returned output is capped at 1 MB.

Implementation is `docker exec` against that session's container, with the command wrapped
in coreutils `timeout`. No agent process inside the sandbox, no extra moving parts. A
command that hits its timeout is reported as a transport error (code 103 / HTTP 504, see
`04-interfaces.md`), not as a command failure.

**Bulk data goes in through stdin.** A file or an archive enters the workspace the way it
would on any Unix box, piped into a command:
`cat > topics/nightly-import/index.md < index.md`, or
`tar -x -C talks` fed a tar stream. The HTTP form is
`POST /sessions/{id}/exec/stdin` (see `04-interfaces.md`). This replaced a side door an
agent found during testing — `docker cp` into the sandbox from the host — which bypasses
the audit log and only works when the agent runs on the same machine as Docker: true on a
laptop, not on the VM.

Every invocation is appended to the session's audit log, stdin included, before the result
is returned.

There is no allowlist. `rg`, `ls`, `cat`, `mv`, `sed`, `python3`, `git`, pipes, `jq` all
work because they are in the sandbox image and the shell is real. The safety property comes
from the boundary, not from inspecting the command.

## Landing changes

The agent does nothing to land its work. It edits files in `/workspace`; when the session ends,
lore commits them and lands the commit (see `03-git-model.md` for the mechanics). From the
session's point of view: write the files, then `lore_session_close`, or just stop, since 30 idle
minutes does the same.

If someone else changed the same lines meanwhile, the commit is kept on a side branch and the
session says `unmerged`; opening a session on that branch is how it is fixed.

## Ending a session

**Explicit close** (`lore_session_close`, `DELETE /sessions/{id}`; owner or admin). The
orchestrator stops and removes the container, builds one commit from the workspace and lands
it (`03-git-model.md`), deletes the workspace, and marks the session closed with
`close_reason = closed by caller`.

**Idle timeout.** A reaper runs every `LORE_REAPER_INTERVAL_MINUTES` (default 1) and closes any
session with no command activity for longer than the setting `sessions.idle_minutes` (`LORE_SESSIONS_IDLE_MINUTES`) (default **30**),
the same way, with state `expired`. Unlike in the first design, an idle session's work is not
thrown away: it is committed like any other. What the agent forgot to close still lands.

**What is committed.** Only a session that may write and whose person still has write access
at that moment. A read-only session (a Read grant, or `read_only` at creation) never commits;
its `changes` is `none`. If the person lost write access, or was disabled, before the close, the
work is discarded and a `commit` audit event with `result: discarded` says why.

**If committing fails** the session is marked `failed` with `changes: failed`, a `fail` audit
event records the error, and the **workspace is kept for 24 hours** so an operator can look at
it; the reaper removes it afterwards. The same holds for a session whose sandbox died. A session whose creation failed has its workspace removed at once.

**Workspaces.** A successful close deletes the workspace immediately. The reaper removes any
workspace still on disk for a session that failed more than 24 hours ago.

On boot the orchestrator reconciles: a live session whose container is gone is marked failed,
and a stray sandbox container with no live session is removed.

## Session record

One row in the `sessions` table of `lore.db`. Rendered as JSON, which is what
`GET /sessions` and `GET /sessions/{id}` return:

```json
{
  "id": "k7m2xq",
  "state": "closed",
  "knowledge_base": "support",
  "grant": "write",
  "changes": "unmerged",
  "unmerged_branch": "unmerged/k7m2xq",
  "commit": "5d0c...",
  "branch": "session/k7m2xq",
  "user": "alice@example.com",
  "user_id": "3f2c",
  "token_label": "claude-code-laptop",
  "purpose": "Work out why the nightly import skipped a run",
  "read_only": false,
  "base_commit": "a1b2c3d",
  "created_at": "2026-09-03T09:14:22Z",
  "last_activity_at": "2026-09-03T09:31:05Z",
  "closed_at": "2026-09-03T09:40:00Z",
  "close_reason": "closed by caller"
}
```

`user` and `token_label` come from the credential that created the session (a token's label, or the connected app's name); `purpose` stays
free-text. `grant` is what the session may do (`read` for a read-only session), `changes` is
what became of its work (`03-git-model.md`), and `branch` is the workspace's local branch name.
The row also holds the container id, the workspace path, the creating IP, and, for a session
fixing a side branch, the branch it started from and the `main` it saw when it opened. The row
lives in SQLite, not memory, so the orchestrator survives a restart.

**Who sees it.** A session, its commands and its audit log are visible only to its owner and to
administrators. Anyone else gets "not found". Listing returns your own sessions; an
administrator lists everyone's.

## Audit log

Append-only `audit_events` table in `/srv/lore/lore.db`, one row per event, keyed by session.
Each row stores the operation, the acting user and token, the client IP (`X-Forwarded-For`
behind the reverse proxy on the VM), exit code, duration, full byte counts, and the first
64 KB of stdin, stdout and stderr, with a `truncated` flag when any stream exceeded that.
Binary stdin (a tar stream) is noted as `<binary, N bytes>` rather than stored.
`GET /sessions/{id}/log` renders it as one JSON object per line:

```json
{"ts":"2026-09-03T09:15:01Z","session":"k7m2xq","op":"exec","user_id":"3f2c","token_id":"9b7e","ip":"10.0.0.5","cmd":"rg -l 'nightly import' topics/","exit":0,"ms":34,"stdout_bytes":128}
{"ts":"2026-09-03T09:15:40Z","session":"k7m2xq","op":"exec","user_id":"3f2c","token_id":"9b7e","ip":"10.0.0.5","cmd":"cat topics/nightly-import/schedule.md","exit":1,"ms":8,"stderr":"cat: topics/nightly-import/schedule.md: No such file or directory"}
{"ts":"2026-09-03T09:15:58Z","session":"k7m2xq","op":"exec","user_id":"3f2c","token_id":"9b7e","ip":"10.0.0.5","cmd":"tar -x -C talks","exit":0,"ms":41,"stdin_bytes":204800,"stdin":"<binary, 204800 bytes>"}
{"ts":"2026-09-03T09:40:00Z","session":"k7m2xq","op":"unmerged","branch":"unmerged/k7m2xq","commit":"5d0c...","author":"alice@example.com"}
```

Record failures as carefully as successes. Failed reads and empty searches are the most
informative signal about structural gaps in the knowledge base.

Output beyond the first 64 KB per stream is not kept; the byte counts and the `truncated`
flag record that it existed. The operations are `create`, `exec`, `commit` (landed or
discarded), `unmerged`, `close`, `reap` and `fail`; rows with `push` exist only from the first
design, when sandboxes pushed. Commits are recorded by the orchestrator itself, since it
builds them (see `03-git-model.md`). The log of a session is readable by its owner and by
administrators only.

**Retention.** Ended sessions, their commands and the activity log are kept for the
`activity.retention_days` setting (default a year) and then removed by the server; the knowledge bases'
own history, in git, is never touched. See `04-interfaces.md`, "What the administration pages read".

## Concurrency

Two sessions editing the same file is expected to be rare at current team size, but the
design handles it rather than assuming it away. Each session has its own workspace, so they
never interfere while working. The only interaction point is the landing at close, where
lore merges what it can and keeps the rest on a side branch. Landings are serialized by one
lock; nothing else locks.

## Upgrading from the first version

A server of the first version (one repository `knowledge.git`, users with tokens, no knowledge bases) is upgraded **in place, when the
new version first starts on its data directory**; nothing is exported or re-entered.

- The repository becomes the first knowledge base with its **whole history** (`main` is exactly where it was). Its
  name is `LORE_FIRST_KNOWLEDGE_BASE` (default `Knowledge`; the slug is made from the name, or set with
  `LORE_FIRST_KNOWLEDGE_BASE_SLUG`). The sandboxes' old branches (`session/<id>`) stay in it as history.
- Every user is kept and becomes a **person**. A name shaped like an email address becomes their address. A name that is
  not (a bot's name, a login) is **kept as it is and shown as needing an email address**: nobody is guessed to be a machine
  account, and the administrator adds the address by hand (People) or leaves them. Each person gets **Read & write** on
  the first knowledge base, as they had it; administrators stay administrators.
- **Existing tokens keep working** and show on their person's page under Connected apps (as a token, with Disconnect).
  People get no new tokens; they connect apps by signing in.
- A session that was **open** keeps all its work: what it committed, what it never pushed, and what it never committed (new
  files included) becomes one commit by its person on `unmerged/<session>`, flagged like a conflict (their agent opens a
  session on that branch to fix it), and the session is closed. The workspace's own `.git` is never read.
- Earlier sessions and their audit trail stay, attached to the first knowledge base; the sessions that landed work read as
  `committed`.
- A copy of the old database and repository is written first, as `upgrade-from-v1.tar.gz` in the data directory. If the upgrade stops half way, the next start finishes it; it never overwrites a knowledge base that is already there.
- Afterwards the old tool is gone: the `lore` command-line client, the git remote and `LORE_REMOTE_*` settings, the mirror and
  the sandboxes' network. See the deployment guide for what to change on the host.
