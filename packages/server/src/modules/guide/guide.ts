/**
 * The guide: how lore works, for an agent or a person meeting it for the first time.
 * One text, served three ways (MCP initialize instructions, GET /guide, ).
 * It covers the mechanism only. What to write and where is the knowledge repository's own
 * business, kept in that repository by its owners.
 */
export const GUIDE = `# How lore works

lore is a knowledge base kept as plain markdown files in a git repository, following the
Open Knowledge Format. People and AI agents read and write it the same way: through a
session, which is a sandboxed shell in a private checkout of the repository.

This guide explains the mechanism so you can start without anyone explaining it to you. Read
it once. A team that uses lore seriously then writes its own conventions, in its repository
(an AGENTS.md, a skill, a CONTRIBUTING file): the directory layout it wants, the document
types it uses, when to write. After that, those conventions are what to follow; this guide
only gets you to that point.

## Knowledge bases and sessions

- One lore server holds several knowledge bases, and each person has a grant on some of them:
  Read, or Read & write. Call lore_knowledge_bases first: it lists the ones you can reach with
  their slug, a description of what each holds, and your grant. Always name the knowledge base
  when you open a session; lore never guesses.
- Create a session for a task (lore_session_create, with the knowledge base's slug and a
  one-line purpose). It gives you /workspace: a copy of the knowledge base as it is now. What
  you do there is invisible to others until the session ends.
- Run ordinary shell commands in it: rg, cat, ls, sed, awk, jq, python3, git for reading
  history. The sandbox has no network at all; everything you need is in the checkout.
- With only Read, a session reads but never changes the knowledge base.

## Reading

Start with index.md at the root, then the index.md of the directory you need. Index files are
the map; read documents only when the map points at them. Search with rg before assuming
something is not there. The knowledge base may keep its own conventions in a file such as
AGENTS.md or CONTRIBUTING.md; if it does, read that before writing.

## Writing and landing

You only edit files. Do not run git add, commit or push; there is nothing to push to, and
lore does it for you. When you close the session (lore_session_close), or after 30 minutes
without a command, lore commits everything that changed in /workspace, in the name and with
the email of the person you act for, with your purpose as the commit message, and lands it on
the knowledge base's main. There is no review step; mistakes are corrected by a later change,
and git history keeps everything. lore never judges content.

If someone else changed the same lines in the meantime, your commit cannot be merged. Nothing
is lost and main is not touched: the commit is kept on a side branch, unmerged/<session>, the
closed session says so, and the person and the administrators are told. To fix it, open a new
session on that knowledge base with branch set to unmerged/<session>. lore prepares /workspace
for you: your commit with the current main already merged into it. Where the two disagree, the
files carry conflict markers (<<<<<<< ======= >>>>>>>): read both sides, leave the files as they
should be, and close the session. You do not run git merge. When that lands, the side branch is removed.
A session whose files still contain a whole conflict block (the three marker lines) is not landed either: it waits on its side
branch again, with the reason, until the markers are resolved.

An app acts only as its person, and lore checks the person's access on every call. If the
person's access is removed, what a session has changed is discarded when it ends.

## The format

Documents follow the Open Knowledge Format, which asks for little:

- Every document starts with a YAML frontmatter block, and that block has a type.
- index.md is the table of contents of its directory and carries no frontmatter, except the
  root one, which declares okf_version.
- log.md is reserved for a chronological history of changes.
- Optional fields record where facts came from and how fresh they are: sources, generated,
  verified, stale_after, status.

You do not have to read the full specification, but it is one step away whenever you want it:
the lore_guide tool with topic "okf" (MCP), /usr/share/lore/OKF-SPEC.md inside any session,
or GET /guide/okf (HTTP). Nothing is validated by the server; the
format is a convention readers rely on, not a gate.

## Bulk data

Command output is capped at 1 MB, and a tool call carries no stdin. Write files in the sandbox
with the shell (heredocs, \`tee\`); for something large, split it into several commands.

## Audit

Every command, its exit code, and its output are recorded per session, together with who ran
it and from where, and so is the commit it ended in. A person sees their own sessions;
administrators see all of them. Only a session's owner can run commands in it; an administrator can
end it, and can read what it printed only with access to that knowledge base of their own.
`;
