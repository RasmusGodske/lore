# activity

Hides the record of events that belong to no session: sign-ins (with the method and the client
address), sign-ins refused (an address nobody added, a disabled person, a domain not allowed),
backups and their failures. Sessions, commands and commits live in the audit log; the web UI's
activity page puts the two side by side.

Public surface: `ActivityModule` (global), `ActivityService` (`record`, `lastOk`, `purgeBefore`).

Invariants: append-only; nothing here ever holds a secret or a token; rows older than the
retention setting (`activity.retention_days`, default a year) are purged by a daily job.
