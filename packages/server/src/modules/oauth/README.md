# oauth

Hides the MCP authorization flow, so claude.ai, Claude Code and any other MCP client can connect
as a person: protected-resource and authorization-server metadata (RFC 9728 / RFC 8414), dynamic
client registration (RFC 7591), the authorization endpoint (code + PKCE S256), the consent
decision, the token endpoint (authorization code and rotating refresh tokens) and revocation
(RFC 7009), plus the person's list of connected apps with Disconnect. The tables and the token
checks live in the `auth` module (`AppsService`), because *every* request must resolve a token to a
person; this module is only the protocol on top of them.

Public surface: `OauthModule`.

Invariants (spec 04):
- A client is trusted with nothing it did not earn: no redirect before its `client_id` and exact
  `redirect_uri` match a registration; PKCE S256 is mandatory; no client secrets (public clients).
- A code works once and for five minutes; a code or a refresh token presented twice disconnects
  the app (a stolen copy was used).
- An app acts only as its person. Its token resolves to a grant and the grant to the person, whose
  state and access are checked on every call: disabling the person, removing a grant, or pressing
  Disconnect stops the app at once.
- Only a person signed in with a browser can approve; machine accounts cannot connect apps.
- Tokens are opaque and stored as hashes; the pending consent request is held in memory for ten
  minutes.
