# mcp

Hides the Model Context Protocol surface: a stateless streamable-HTTP endpoint at `/mcp` that
exposes the session operations as four tools (`lore_session_create`, `lore_session_list`,
`lore_session_close`, `lore_shell`), `lore_knowledge_bases` (the knowledge bases the person can
reach: name, slug, markdown description, grant) and `lore_guide`, which returns the guide or the OKF
specification on request bound to the authenticated principal. The server hands clients the guide
as its initialize instructions, and the tool descriptions repeat the essentials; they add
nothing the HTTP API cannot do. Session creation always names a knowledge base by slug; every
call asks `AccessService` as the authenticated person, so a revoked grant stops it at once.
