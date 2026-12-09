# timeline

Hides how the activity log is put together: one newest-first list of what happened on the server,
drawn from two records, the activity record (sign-ins, refused sign-ins, backups) and the audit
record of every session (opened, each command in full, closed by the agent or after being idle,
commits, commits kept on a side branch). Filters: kind (everything, sign-ins, sessions, commits,
backups), person, knowledge base, date. Paginated.

It is a *data view*: it reads tables other modules own, owns none and writes nothing, so what a
reader sees can never disagree with what was recorded.

Public surface: `TimelineModule`, `TimelineService`. Admin only (`/admin/activity`).
