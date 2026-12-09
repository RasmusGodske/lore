---
name: deploy-lore
description: Set up a lore server from nothing to working - choose a host, create the VM or use an existing one, set the environment, start the stack, finish first-start setup, add a sign-in provider (Google, Authentik, Microsoft Entra ID), create the S3 backup bucket with object lock, add people and knowledge bases, connect an MCP client and verify. Use when asked to deploy, install, set up or stand up lore, or to add backups or sign-in to a lore server.
---

# Deploy lore

You are setting up a lore v2 server. The reference is `deploy/README.md` (read it first, the
environment table in section 5 and the backup section 6 especially) and `spec/04-interfaces.md`.
Do the steps in order. Each step ends with a check; do not move on until it passes.

## What to ask the human for, and when

Ask for all of this up front, in one message, so you are not stopping half way:

1. **The domain** the server will live at (`lore.example.com`) and where its DNS is managed. Without
   DNS control you cannot get a certificate.
2. **The host**: a new Hetzner server (needs `HETZNER_API_TOKEN` for an empty project, an SSH public key,
   a server type and location) or an existing Ubuntu 24.04 VM with SSH access, Docker, gVisor and Caddy
   (or ask whether cloud-init may be applied to a new one at another provider).
3. **The sign-in provider** and who administers it: Google, Authentik, Microsoft Entra ID or another
   OpenID Connect provider. The human (or their identity admin) registers the app there (step 6) and
   gives you the **client id and client secret**, and for Authentik/Entra the **issuer address**.
4. **The first administrator's email address**, exactly as the provider will report it.
5. **The backup bucket**: AWS S3 or Scaleway Object Storage, in which account, and whether you may create
   it (needs an account that can create buckets and IAM users) or the human makes it and gives you the
   **endpoint, region, bucket name, access key id and secret access key** of a restricted key (step 8).
   Also "Keep backups for" in days (default 90): with compliance lock, every backup costs storage for
   that long and cannot be deleted sooner, so confirm the number.
6. **Where the secret key will be kept** besides the server (a password manager or secret store). Ask now.

## What never to do

- **Never print, log, echo or commit a secret**: client secrets, the S3 secret key, `LORE_SECRET_KEY`,
  `HETZNER_API_TOKEN`, tokens, and the setup code outside this conversation. Write them straight into
  `.env` (mode 600) on the server; do not `cat` that file or show `docker compose config` output. Report
  that a secret is "set", never its value.
- **Never turn off, loosen or work around the bucket's object lock**, and never give lore credentials
  that can change it. Compliance mode cannot be shortened; do not try to "clean up" locked test files.
- **Never push** to any git remote on the server's behalf, or run `git push` from a session: there is no
  remote, and lore lands changes itself. Do not edit the repository under `data/` by hand.
- **Never run the repository's stack tests** against this server (they write to `main`), and never start a
  first-version server beside another one on the same Docker daemon.
- Do not use `runc` on a public host; do not open ports other than 22, 80, 443; do not publish the
  orchestrator's port on a public address. Never delete ufw rules by number.
- Do not invent values the human has to supply (provider credentials, bucket keys). Stop and ask.

## 1. Choose the host

- New Hetzner server: `HETZNER_API_TOKEN=... deploy/create-server.sh <domain> <pubkey file> [type] [location]`.
  It prints the IP. (Do not echo the token.)
- Another provider: substitute `__DOMAIN__` and `__SSH_KEY__` in a copy of `deploy/cloud-init.yml` and
  give it as user data to an Ubuntu 24.04 server with >= 2 vCPU and 4 GB, ports 22/80/443 open.
- Existing VM: it needs Docker with the compose plugin, gVisor registered as the `runsc` runtime, and
  a reverse proxy with TLS (Caddy, see `deploy/Caddyfile.example`) to `127.0.0.1:8480`.

Check: you can `ssh deploy@<ip>`; `cloud-init status --wait` says `done`; `cat /var/log/lore-runsc-check.log`
shows the `hello-world` text. If the gVisor check failed, stop and tell the human.

## 2. DNS

Create (or ask the human to create) an `A` record `<domain>` to the IP.

Check: `dig +short <domain>` returns the IP.

## 3. Install and set the environment

On the server:

```bash
git clone https://github.com/RasmusGodske/lore.git /srv/lore && cd /srv/lore
cp /etc/lore/compose.env .env && chmod 600 .env
```

Edit `.env` (see `deploy/README.md` section 5 for every name). At minimum:

- `LORE_SANDBOX_RUNTIME=runsc`, `LORE_PUBLIC_BIND=127.0.0.1`, `LORE_VERSION` pinned to a release.
- `LORE_SERVER_PUBLIC_URL=https://<domain>` (no trailing slash).
- `LORE_SECRET_KEY=` a fresh random string (`openssl rand -base64 32`), generated on the server and
  piped into the file, then handed to the human to store (step 10).
- `LORE_SIGNIN_METHODS='[{"id":"...","kind":"...","name":"...","issuer":"...","client_id":"...","client_secret":"..."}]'`
  once step 6 has given you the provider's values. It is one line, in single quotes; `$` in a value is
  written `$$`. `kind` is `google`, `authentik`, `entra` or `oidc`.
- Optionally `LORE_BACKUPS_*` (step 8); they can also be saved later in the UI.

Do step 6's provider registration **before** the first start if you can, because first-start setup signs
the administrator in through a method set in the environment.

## 4. Start

```bash
docker compose pull && docker compose up -d
```

Check: `curl -s http://127.0.0.1:8480/health` is `{"ok":true}` and `curl -s https://<domain>/health` is
the same with a valid certificate. `docker compose ps` shows the orchestrator `Up`. If it exits,
`docker compose logs orchestrator` says why (a bad `LORE_SIGNIN_METHODS` JSON is logged and ignored, not
fatal: look for "is not valid").

## 5. First administrator

`docker compose logs orchestrator | grep 'Setup code'` gives `Setup code: XXXX-XXXX`. Give the code to
the human (it is a one-time credential, valid until used or the next restart) and have them open
`https://<domain>/setup`, enter it, type the administrator's email and sign in with the provider. Or, if
you are acting for them in a browser, do it with their go-ahead.

Check: `curl -s https://<domain>/setup/status` says `"needed":false`, and `https://<domain>/manage` opens the administration area as that
person. Setup finishes only if the provider confirms that exact address; a mismatch saves nothing, so
retry with the right address.

If the code never appears an administrator already exists: sign in normally. If the administrator was
lost, `docker compose exec orchestrator lore-admin user create <email> --admin` (or `user admin <email>`)
and then sign in.

## 6. Add a sign-in method (and register the app at the provider)

The **redirect address** to register is always `<public url>/auth/callback`, for example
`https://lore.example.com/auth/callback`, exactly, with no trailing slash. lore asks the provider for the
scopes `openid email profile` and needs a **verified email address** in the ID token.

**Google** (`kind: google`, issuer `https://accounts.google.com`, filled in for you in the UI):
1. Google Cloud Console > APIs & Services > OAuth consent screen: choose *Internal* if the people are all in
   one Google Workspace, otherwise *External* and publish it (a "testing" app only admits listed testers).
2. Credentials > Create credentials > OAuth client ID > *Web application*.
3. Authorized redirect URIs: add `<public url>/auth/callback`. Create, and copy the client id and secret.

**Authentik** (`kind: authentik`, issuer `https://<authentik host>/application/o/<slug>/`, trailing slash
included):
1. Applications > Providers > Create > *OAuth2/OpenID Provider*; client type *Confidential*; a signing key
   (so tokens are RS256); scopes `openid`, `email`, `profile`.
2. Redirect URIs/Origins: *Strict* `<public url>/auth/callback`.
3. Applications > Create, with that provider and a slug (the `<slug>` of the issuer). Copy the client id
   and secret from the provider.

**Microsoft Entra ID** (`kind: entra`, issuer `https://login.microsoftonline.com/<tenant id>/v2.0`):
1. Entra admin center > App registrations > New registration; supported accounts: this directory only
   (single tenant); Redirect URI: platform *Web*, `<public url>/auth/callback`.
2. Overview: copy the *Application (client) ID* and *Directory (tenant) ID*.
3. Certificates & secrets > New client secret; copy the **Value** (not the secret id) now: it is shown once.
4. Token configuration > Add optional claim > ID token > `email` (and `verified_primary_email` if offered),
   accepting the permission prompt. Without an `email` claim lore refuses every sign-in.

Then give the values to lore: either in `LORE_SIGNIN_METHODS` (on, locked, needs a restart) or in the UI,
**Manage > Settings > Signing in > Add a sign-in method**, whose **Check provider** button reads the issuer's
discovery document. Once added, its **test sign-in** shows that the provider works without saving anything.

Check: `https://<domain>/signin` shows a button for it; the test sign-in says it worked as the right
address; signing out and in again lands in lore. A person not on the People list is refused with "you can't
sign in yet" and that attempt appears in Manage > Activity (Sign-ins). Optionally restrict by email domain
in Settings (`signing_in.allowed_domains`); that is an extra check on top of the list, not a replacement.

## 7. Add people and knowledge bases

In **Manage > People > Add a person**: each person's email address (exactly as the provider reports it);
make administrators where wanted. Machine accounts (bots) are separate: **Add machine account**, which
shows the first token once, so hand it directly to whoever runs the bot.
In **Manage > Knowledge bases > New**: a name, a slug (lowercase letters, digits, `-`; fixed once made) and a
description. Then give people a **Read** or **Read & write** grant on it; the creator gets Read & write.
An administrator has no content access without a grant.

Check: a non-administrator signed in sees only the knowledge bases they hold, in the sidebar, with the
grant; a person without a grant gets "not found" for a knowledge base's address.

## 8. Backups to S3 with object lock

Follow `deploy/README.md` section 6 for the exact commands. In short, for AWS or Scaleway:

1. Create the bucket **with object lock enabled** (only possible at creation). Never reuse a bucket
   that was made without it.
2. Set the **default retention**: mode **COMPLIANCE**, days >= "Keep backups for" (90 by default).
3. Make a **restricted key** for lore only: list the bucket and its versions, read the lock configuration,
   put/get/(delete) objects under the prefix, and `PutObjectRetention` (AWS needs it for uploads that carry
   a lock). Not the account's root or full-access key.
4. Add a **lifecycle rule** as a safety net (expire later than "Keep backups for", clean up incomplete
   multipart uploads).
5. Enter the endpoint (empty for AWS; `https://s3.fr-par.scw.cloud` for Scaleway Paris), region, bucket,
   prefix, key id and secret in **Manage > Settings > Backups**, or set `LORE_BACKUPS_*` in `.env`.
   Set "Keep backups for" to the number you agreed.

Check: **Test connection** reports success (the message that the test file *could not be removed because of the
object lock* is the lock working). The Settings page shows **no** warning about object lock being off.
**Back up now** produces an entry, and `GET /admin/backups` (as an administrator) shows the last backup and
the lock as enabled with mode COMPLIANCE. Also `docker compose exec orchestrator lore-admin backup list` (with
`LORE_BACKUPS_*` in `.env`) lists the archive. If the lock warning shows, fix the bucket; do not change
lore's side.

## 9. Connect an MCP client

The address is `https://<domain>/mcp`. Claude Code: `claude mcp add --transport http lore https://<domain>/mcp`, then
authenticate with `/mcp`; claude.ai: Settings > Connectors > custom connector with the URL. The browser opens;
the person signs in and approves on the consent screen, which lists the knowledge bases they can reach.

Check: the client lists the tools `lore_knowledge_bases`, `lore_session_create`, `lore_shell`,
`lore_session_list`, `lore_session_close`, `lore_guide`; `lore_knowledge_bases` returns the person's
knowledge bases and grants; a test session writes a file, is closed, and the change shows in the
knowledge base's page as a new commit by that person. The app appears under **Your account > Connected apps**.
(Use a scratch knowledge base for this and delete it afterwards: archive it, then delete with its slug typed.)

## 10. Check the activity log, and keep the secret key

Open **Manage > Activity**: you should see the sign-ins (successful and refused), the session and its commands
and commit, and the backup. Anything surprising there (a refused sign-in of someone who should be allowed)
means a missing person or a wrong address.

**The secret key** is `LORE_SECRET_KEY` from `.env` (or, if you did not set it, the file
`/srv/lore/data/secret.key`). It is **never in a backup**. Hand it to the human to store in their password
manager or secret store, in a place that does not live on this server, and confirm they have. Without it a
restore works but every saved secret (the S3 secret key, sign-in secrets saved in the UI) must be typed again.
Say so in your report; do not include the key's value in it unless the human asked for it in this chat.

Also tell the human: how to restore (`deploy/README.md` section 7: stop the server, `lore-admin backup restore`),
the break-glass for a lost administrator (`lore-admin user create <email> --admin`), and that lore never
changes the bucket's lock.

## Final report

Say: the public URL; the administrators; the sign-in methods on; the knowledge bases created and who has
grants; the backup bucket, region, retention and the result of Test connection and the lock status; the
version running; that the secret key is stored by the human (or not yet, flagged); and anything you could not
verify.
