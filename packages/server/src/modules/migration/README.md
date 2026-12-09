# migration

Hides how a server of the first version (one repository, users and tokens, no knowledge bases) becomes a
server of this one, in place, at start. It is a one-time job that by nature touches other modules' data
(users, grants, sessions, the repository's place on disk), so it does that with plain SQL and git inside
one service and nothing else does.

Public surface: `MigrationModule`, `LegacyUpgradeService` (`run`, `needed`), `UpgradeReport`.

Promises (the test plan; see spec 02 "Upgrading"):
- The single repository becomes the first knowledge base with its **whole history**, named by
  `LORE_FIRST_KNOWLEDGE_BASE` (default "Knowledge").
- Every user is kept; an email-shaped name becomes their address, any other name is kept and shown as
  needing one (nobody is guessed to be a machine account). They get Read & write on the first
  knowledge base, as they had, and **their tokens keep working**.
- A session that was open keeps **all** its work (committed, unpushed, uncommitted) on `unmerged/<session>`,
  flagged to the person like a conflict; the workspace's own `.git` is never read.
- A copy of the old database and repository is written first (`upgrade-from-v1.tar.gz` in the data
  directory). Running it again, or after a crash, finishes the job; it never overwrites a knowledge base.
