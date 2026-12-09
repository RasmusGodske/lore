# sessions

Hides the session lifecycle (spec 02): a session is a row, a workspace cloned from a knowledge
base's `main` (or from a side branch being fixed), and a sandbox container with no network;
commands run in it through `docker exec`. It ends by explicit close or idle reap, and ending
means committing: the sandbox is stopped, one commit is built from the workspace files as the
person and landed (spec 03), and the session records what became of it in `changes` (`open`,
`committed`, `none`, `unmerged`, `fixed`, `failed`). Owns the entry points (`SessionsController`)
and the reaper (`ReaperService`: every `LORE_REAPER_INTERVAL_MINUTES`, closing sessions idle for
the setting `sessions.idle_minutes` (`LORE_SESSIONS_IDLE_MINUTES`)).

Public surface: `SessionsModule`, `SessionsService` (create, get, getFor, list, exec, close,
reapIdle, reconcile, touch) and the `SessionDto`/`ExecResultDto` shapes.

Invariants: creating a session needs a grant on the named knowledge base, asked of
`AccessService`; a Read grant or `read_only` makes it read-only, and a read-only session never
commits. Only the owner or an admin may see or close a session and its audit log (anyone else gets "not found"); only the owner may exec
into it; an admin reads what it printed only with a grant of their own; 403 otherwise. Every exec re-asks `AccessService`. A command's non-zero
exit is a normal result. If the person has lost write access by close, the work is discarded and
audited. A side branch may be opened only by the owner of the session it came from or an admin,
with write access; landing the fix deletes the branch and marks the original `fixed`. If
committing throws, the session is `failed` and its workspace is kept 24 hours for an operator.
