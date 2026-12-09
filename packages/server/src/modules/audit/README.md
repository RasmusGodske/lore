# audit

Hides the append-only record of what every session did: creation, each command with its exit
code, timing, byte counts and the first 64 KB of stdin/stdout/stderr, the commit a closing
session ended in (`commit`, landed or discarded; `unmerged` when kept on a side branch), close and
reap, failures (`fail`). Rows with `push` exist only from the first design. Every row carries the token, user and client IP that acted. The log of a session is readable by
its owner and administrators only.

Public surface: `AuditModule`, `AuditService.record()`, `AuditService.forSession()`, and the two
pure renderers `toEvent`/`toJsonl` that define the `GET /sessions/{id}/log` wire format.

Accepted data retention: command output and stdin heads are kept on purpose, so a person can
replay what an agent saw; retention is indefinite (spec 02, OPEN).
