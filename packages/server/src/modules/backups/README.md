# backups

Hides how lore protects itself against losing everything: an archive of the database and of every
knowledge base (a git bundle each, all branches), uploaded to an S3 bucket on a schedule (default
every hour, kept 90 days), the test of the connection, the reading of the bucket's object lock,
pruning, and restoring into an empty data directory.

Public surface: `BackupsModule`, `BackupsService`, `createArchive`, `restoreArchive`, and the small S3 helpers
the break-glass command uses.

Invariants (spec 04):
- lore **reads** the bucket's object lock and warns when it is off; it never sets or changes it. The
  lock, not lore, is what makes backups undeletable; the deployment guide says how to set it up.
- On a bucket with object lock, each backup is written with a retention to the same horizon as the
  setting. Pruning removes only what is older than "Keep backups for"; a delete the lock refuses is
  logged, not an error.
- The key that decrypts saved secrets is **never** in a backup (the database holds them encrypted).
  A restore without it brings everything back with the secrets marked "needs re-entering".
- Open sessions' workspaces are scratch and are not backed up; their sessions' records are.
- A failed backup is recorded in the activity log, retried at most every ten minutes, and shown on
  the Settings page; a bucket without a bucket name and keys simply means backups are off.
