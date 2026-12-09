# settings

Hides where a setting's value comes from. Every setting lore has is listed once in `registry.ts`
(key, type, default, validation, section). The effective value is: the environment variable
`LORE_<KEY>` (key upper-cased, dots as underscores) if set, which also **locks** it in the UI;
else what an administrator saved; else the default. Secrets are encrypted at rest (AES-256-GCM)
and are never returned: a view says whether one is saved, a new value replaces it.

Public surface: `SettingsModule` (global), `SettingsService` (`get`, `view`, `all`, `set`).

Invariants (spec 04):
- An environment value always wins, and saving a locked key is refused with the variable's name.
- A secret never leaves the server in a response, a log line or an error message.
- The key that encrypts secrets is `LORE_SECRET_KEY`, or a file `secret.key` in the data
  directory, generated on first use. It is **not** in a backup. A restore without it leaves the
  secrets unreadable: they show `needs_reentry` and the server carries on.
- Saving is all or nothing.
