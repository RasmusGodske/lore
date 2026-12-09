# git

Hides the bare repositories of the knowledge bases (`<data>/kb/<slug>.git`): creating and seeding
one, cloning a workspace for a session, turning what a session left in its workspace into a commit
by the person and landing it on `main`, keeping a browsable read-only checkout of each `main` at
`<data>/checkouts/<slug>`, and the lock that serializes landings.

Public surface: `GitModule`, `GitRepoService`, and the `LandingResult` and `LandingRequest` types.

Invariants (spec 03):
- Nothing from a workspace's `.git` is ever trusted or executed: the sandbox owns it. A commit is
  built with the bare repository as git dir, the workspace as work tree and a private index.
- A landing is a fast-forward of `main`, or an in-memory merge with it. A merge that conflicts
  leaves `main` untouched and keeps the commit on `unmerged/<session>`.
- Landings are serialized, so `main` cannot move between the check and the update.
- The commit's author and committer are the person's email (name and email both). Content is
  never validated.
