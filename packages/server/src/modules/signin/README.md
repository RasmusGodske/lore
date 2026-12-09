# signin

Hides how a person proves who they are in a browser: OpenID Connect against any provider (Google,
Authentik, Microsoft Entra ID, or any other), the list of sign-in methods (those set in the
environment with `LORE_SIGNIN_METHODS`, and those an administrator saved, whose client secret is
sealed with the server's key), the one-time setup code of first start, and the answer to a callback:
signed in, refused, tested, setup done.

Public surface: `SigninModule`, `SigninService`, `MethodsService`, `safeReturn`.

Invariants (spec 04):
- Only a person an administrator added can sign in. A provider that says someone is "verified" and
  whose address is not on the list gets nothing: no account is ever created by signing in.
  The attempt is recorded (with the address and the client IP), and the person sees nothing about
  the server.
- Allowed email domains are an extra check on top of the list, never a replacement for it.
- A callback is accepted once, only for a `state` this process issued, with PKCE (S256) and a
  nonce; the ID token's signature, issuer, audience and expiry are verified against the provider's
  published keys.
- The return address after signing in is a path on this server, never an address elsewhere.
- Setup works only while there is no administrator; the code works once, is compared in constant
  time, and five wrong tries lock it for a minute. Setup finishes only when the provider confirms
  the very address that was typed; otherwise nothing is saved.
- A browser session is an opaque cookie whose hash is stored; whoever disables a person ends their
  sessions at once.
