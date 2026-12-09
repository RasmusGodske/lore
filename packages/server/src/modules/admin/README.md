# admin

Hides the operator's view of a running server behind `/admin/*`, all admin-only: `status`
(version, uptime, sandbox runtime, session counts) and, from the auth module, user management under `/admin/users`. Knowledge bases and their grants are administered under
`/knowledge-bases` (module `knowledge`), also admin-only to change. It
owns no data: every route reads through another module's public surface. This is the part of
the API an agent never uses.
