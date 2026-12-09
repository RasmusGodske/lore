# Deploying on a VM

One small virtual machine runs everything: the orchestrator (`lore-server`, which also serves the
web UI), the sandboxes it spawns under gVisor, and Caddy in front for HTTPS. These steps were
written against Hetzner Cloud; only the server-creation step is provider-specific.

What you need:

- a domain name you can add a record to (`lore.example.com` below);
- an SSH key, and an Ubuntu 24.04 server with at least 2 vCPU and 4 GB of memory;
- a sign-in provider for the first administrator (Google, Authentik, Microsoft Entra ID or any
  OpenID Connect provider), with a client id and secret; see section 5;
- an S3 bucket for backups, made with object lock (section 6).

The agent skill `.claude/skills/deploy-lore/SKILL.md` walks an agent through all of this.

## 1. Create the server

**At Hetzner**, with an API token for an empty project:

```bash
export HETZNER_API_TOKEN=...            # or put it in .env, which is gitignored
deploy/create-server.sh lore.example.com ~/.ssh/id_ed25519.pub cx33 fsn1
```

The script registers your key, creates a provider firewall that allows only ports 22, 80 and 443,
and creates the server with `deploy/cloud-init.yml` as first-boot configuration. It prints the IP
address.

**Anywhere else**: create an Ubuntu 24.04 server, substitute `__DOMAIN__` and `__SSH_KEY__` in
`deploy/cloud-init.yml`, and pass it as user data (cloud-init). Open ports 22, 80, 443.

On first boot, cloud-init installs Docker, gVisor, Caddy and sqlite3, registers `runsc` as a Docker
runtime and runs one container under it as a check, enables the host firewall (ufw: deny incoming,
allow 22, 80, 443), writes the Caddyfile and `/etc/lore/compose.env`, and creates a `deploy` user with
your key and passwordless sudo.

## 2. Point DNS at it

Create an `A` record for your name, `lore.example.com`, with the server's IP. Caddy needs the name to
resolve before it can obtain a certificate, so do this before step 4. Caddy (`/etc/caddy/Caddyfile`,
reference copy in `deploy/Caddyfile.example`) terminates TLS and proxies to `127.0.0.1:8480`; the
orchestrator is never published on a public address.

## 3. Wait for first boot

```bash
ssh deploy@<ip> 'cloud-init status --wait && cat /var/log/lore-runsc-check.log'
```

Expect `status: done` and the `hello-world` text in the log. If the gVisor check failed, stop here:
the deployment must not run sandboxes under `runc` on a public host.

## 4. Install the application

The server needs the compose file and the seed directory; the images are published to the GitHub
Container Registry by the release workflow.

```bash
ssh deploy@<ip>
git clone https://github.com/RasmusGodske/lore.git /srv/lore
cd /srv/lore
cp /etc/lore/compose.env .env      # binds to 127.0.0.1, selects runsc, pins LORE_VERSION, sets the public URL
```

Now complete `.env` with the environment of section 5, at least `LORE_SIGNIN_METHODS` and
`LORE_SECRET_KEY`. Then:

```bash
docker compose pull
docker compose up -d
curl -s http://127.0.0.1:8480/health      # {"ok":true}
curl -s https://lore.example.com/health   # the same, through Caddy with a real certificate
docker compose logs orchestrator | grep 'Setup code'   # Setup code: XXXX-XXXX (open /setup)
```

To run unreleased code instead, copy a checkout to the server and start it with
`docker compose up -d --build`; expect the build to take ten minutes on a small server.

**First start.** While the server has no administrator it prints a setup code to its log (a new one
at every boot until it is used). Open `https://lore.example.com/setup`, enter the code, type the
first administrator's email address and sign in with one of the methods set in the environment.
Setup finishes only when the provider confirms that very address; afterwards the code and the setup
routes are gone. Everything else (people, knowledge bases, more sign-in methods, backups) is done in
the web UI under **Manage**.

People connect their agents by signing in: add `https://lore.example.com/mcp` as a custom connector in
claude.ai, or `claude mcp add --transport http lore https://lore.example.com/mcp` for Claude Code;
the client opens a browser, the person signs in and approves. See the top-level README.

## 5. The environment

Compose reads `/srv/lore/.env`. Every variable below is passed to the container by
`docker-compose.yml`; an empty one counts as not set. Edit the file, then `docker compose up -d`.

**Deployment**

| Variable | Meaning |
|---|---|
| `LORE_VERSION` | Release of the published images to run (`latest`, `0.4.0`, ...). |
| `LORE_SANDBOX_RUNTIME` | `runsc` (gVisor) on the VM; `runc` only for local development. Default `runc`. |
| `LORE_PUBLIC_BIND`, `LORE_PUBLIC_PORT` | Where the published port listens on the host. `127.0.0.1` and `8480` here; Caddy is the only way in. |
| `LORE_HOST_DATA_DIR` | The host path of the data directory (defaults to `./data` beside the compose file, `/srv/lore/data` here). Sandbox bind mounts are created by the host daemon, so it must be the host path. |
| `LORE_INSTANCE` | Names this server among others on one Docker daemon (section 12). Lowercase letters, digits and `-`, up to 40. Default: made from the data directory. |
| `LORE_LOG_LEVEL` | `info` by default. |

**Secrets and sign-in**

| Variable | Meaning |
|---|---|
| `LORE_SECRET_KEY` | Encrypts saved secrets at rest (section 8). Any long random string, for example `openssl rand -base64 32`. If unset, lore creates `data/secret.key`. |
| `LORE_SIGNIN_METHODS` | A JSON array of sign-in methods, on at once, shown locked, not editable in the UI: `[{"id","kind","name","issuer","client_id","client_secret","internal_address?"}]`. `id` is lowercase letters, digits and `-` (up to 30); `kind` is `google`, `authentik`, `entra` or `oidc`. Required for the first start unless you have an administrator already. |
| `LORE_SERVER_PUBLIC_URL` | The address people and providers reach the server at, `https://lore.example.com`. The sign-in redirect address is this plus `/auth/callback`. Without it lore uses what the request says, which behind a proxy is unreliable. |
| `LORE_SIGNING_IN_ALLOWED_DOMAINS` | Comma-separated email domains allowed to sign in, an extra check on top of the People list. |
| `LORE_AUTH_TRUSTED_HEADER`, `LORE_AUTH_TRUSTED_PROXIES` | A login proxy's identity header, and the addresses allowed to set it; always together. Section 11. |

`LORE_SIGNIN_METHODS` is a single line in `.env`, in single quotes so the JSON survives. The client
secret is in the file, so keep the file private (`chmod 600 .env`):

```
LORE_SIGNIN_METHODS='[{"id":"google","kind":"google","name":"Google","issuer":"https://accounts.google.com","client_id":"1234.apps.googleusercontent.com","client_secret":"..."}]'
```

A `$` in a value must be doubled (`$$`) in a compose `.env` file. A method saved in the UI instead
(Manage > Settings > Signing in) is stored with its secret encrypted, and can be edited; one set here
cannot.

**Settings that can also be set in the UI.** The environment name is `LORE_` plus the key in capitals,
dots as underscores. A value set in the environment wins and is shown locked in the UI.

| Variable | Default | Meaning |
|---|---|---|
| `LORE_SESSIONS_IDLE_MINUTES` | 30 | A session idle this long is closed and its changes committed. |
| `LORE_ACTIVITY_RETENTION_DAYS` | 365 | How long the activity log and ended sessions are kept. The knowledge bases' own history is never touched. |
| `LORE_BACKUPS_ENDPOINT` | empty (AWS) | S3 endpoint, e.g. `https://s3.fr-par.scw.cloud`. |
| `LORE_BACKUPS_REGION` | | S3 region. |
| `LORE_BACKUPS_BUCKET` | | The bucket. Backups are off until bucket and keys are set. |
| `LORE_BACKUPS_PREFIX` | `lore/` | Key prefix inside the bucket. |
| `LORE_BACKUPS_ACCESS_KEY_ID`, `LORE_BACKUPS_SECRET_ACCESS_KEY` | | The access key. The secret is sealed with the secret key if saved in the UI. |
| `LORE_BACKUPS_INTERVAL_HOURS` | 1 | How often a backup is taken. |
| `LORE_BACKUPS_KEEP_DAYS` | 90 | The UI's "Keep backups for". lore removes older backups, and on a bucket with object lock writes each with a retention to this horizon. |

**Upgrading from the first version only**

| Variable | Meaning |
|---|---|
| `LORE_FIRST_KNOWLEDGE_BASE` | Name of the knowledge base the old repository becomes (default `Knowledge`). |
| `LORE_FIRST_KNOWLEDGE_BASE_SLUG` | Its slug, if not made from the name. |

Other tuning variables the server reads (all optional): `LORE_PORT` (internal, 8080),
`LORE_SANDBOX_MEMORY_BYTES`, `LORE_SANDBOX_CPUS`, `LORE_SANDBOX_PIDS_LIMIT`,
`LORE_REAPER_INTERVAL_MINUTES`, `LORE_EXEC_*`. They are not passed through by `docker-compose.yml`;
add them to its `environment` block if you need them.

## 5.1 Add a sign-in provider

Whatever the provider, you register lore as an application ("client") there with the redirect
address `https://lore.example.com/auth/callback` (exactly that, with your public address), and get a
client id and client secret back. The `issuer` is:

| Provider | `kind` | `issuer` |
|---|---|---|
| Google | `google` | `https://accounts.google.com` |
| Microsoft Entra ID | `entra` | `https://login.microsoftonline.com/<tenant id>/v2.0` |
| Authentik | `authentik` | `https://<authentik host>/application/o/<application slug>/` |
| any OpenID Connect provider | `oidc` | its issuer address (the one in its discovery document, `<issuer>/.well-known/openid-configuration`) |

The provider-side steps for each are in `.claude/skills/deploy-lore/SKILL.md`. Once one method is on, more
can be added in the UI (Manage > Settings > Signing in), with a wizard that checks the provider and a
test sign-in that saves nothing.

## 6. Backups to an S3 bucket

lore backs itself up: every hour (setting) it writes one `lore-backup-<time>.tar.gz` to an S3 bucket,
holding a snapshot of the database, a git bundle of every knowledge base with all its branches, and a
manifest. Open sessions' workspaces are scratch and are not in it. **There is no timer, script or
rsync on the host any more.**

lore cannot make its own backups undeletable: that is the bucket's job. Create the bucket with **object
lock in compliance mode**, so that nobody, not even an owner of the account holding the keys, can delete or
overwrite a backup before its retention ends. lore only *reads* the lock (`GetObjectLockConfiguration`)
and warns on the Settings page when it is off or has no default retention; it never sets or changes it.
On a bucket with object lock each backup is written with a retention to the same horizon as "Keep
backups for".

**Compliance mode cannot be undone.** Objects written under it stay, and are billed, for their whole
retention, and nobody can shorten it. Pick "Keep backups for" with that in mind, and try everything on a
throwaway bucket first.

### AWS S3

1. **Create the bucket with object lock on.** Object lock can only be enabled when the bucket is created
   (or later through AWS support). In the console: S3 > Create bucket > name and region >
   *Advanced settings* > *Object Lock* > Enable. This turns on versioning too. With the CLI:

   ```bash
   aws s3api create-bucket --bucket example-lore-backups --region eu-north-1 \
     --create-bucket-configuration LocationConstraint=eu-north-1 --object-lock-enabled-for-bucket
   ```

2. **Set the default retention: COMPLIANCE, for at least as many days as "Keep backups for"** (90 by
   default). Console: bucket > Properties > Object Lock > Edit > Default retention enabled, mode
   Compliance, 90 days. CLI:

   ```bash
   aws s3api put-object-lock-configuration --bucket example-lore-backups --object-lock-configuration \
     '{"ObjectLockEnabled":"Enabled","Rule":{"DefaultRetention":{"Mode":"COMPLIANCE","Days":90}}}'
   ```

   Keep the bucket's block-public-access settings on (the default).

3. **Make an IAM user for lore with only what it needs**, and an access key for it. Replace the bucket name
   and keep the prefix equal to `LORE_BACKUPS_PREFIX` (default `lore/`):

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow",
         "Action": ["s3:ListBucket", "s3:ListBucketVersions", "s3:GetBucketObjectLockConfiguration"],
         "Resource": "arn:aws:s3:::example-lore-backups" },
       { "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:PutObjectRetention", "s3:GetObject", "s3:DeleteObject", "s3:DeleteObjectVersion"],
         "Resource": "arn:aws:s3:::example-lore-backups/lore/*" }
     ]
   }
   ```

   - `PutObject` writes backups; `GetObject` reads them back (restore, test); `ListBucket` and
     `ListBucketVersions` list them; `GetBucketObjectLockConfiguration` is the lock check.
   - `DeleteObject` and `DeleteObjectVersion` are only for pruning backups older than "Keep backups for"
     and for the connection test's file. They are optional: without them lore logs that it could not prune
     and your lifecycle rule (below) does the job. With a compliance lock, a delete before the retention
     ends is refused by S3 whatever the policy says, so granting them does not weaken the lock.
   - `PutObjectRetention` is needed because lore sends the retention date with each upload; S3 checks
     that permission whenever an upload carries a lock mode.
   - The key cannot change the bucket's lock or policy: it has no `PutBucketObjectLockConfiguration`,
     no `BypassGovernanceRetention`, and none of them would bypass compliance mode anyway.

4. **Give lore the bucket** (UI, or the environment of section 5): endpoint empty, region
   `eu-north-1`, bucket `example-lore-backups`, prefix `lore/`, the key's id and secret.

5. **Add a lifecycle rule as a safety net** (bucket > Management > Lifecycle rules): scope to prefix
   `lore/`; *expire current versions* after, say, 120 days (more than "Keep backups for"); *permanently
   delete noncurrent versions* after 1 day; *delete expired object delete markers*; and *delete
   incomplete multipart uploads* after 7 days. S3 will not remove a version before its lock
   expires, so the rule only cleans up what lore did not.

### Scaleway Object Storage

The same idea, with Scaleway's names. Check the console for the current labels of the options.

1. **Create the bucket with object lock on** (Object Storage > Create a bucket > region, for example
   Paris `fr-par` > enable *Object Lock*, which requires and turns on versioning). Object lock cannot be
   added to an existing bucket.
2. **Set the default retention: Compliance mode, at least "Keep backups for" days**, in the bucket's
   settings, or through the S3 API with the commands of the AWS section and
   `--endpoint-url https://s3.fr-par.scw.cloud`.
3. **Make an API key for an IAM application** (IAM > Applications > create > API key), and give the
   application a policy limited to this project's Object Storage: read, write and (optionally, for
   pruning) delete of objects, and read of buckets (`ObjectStorageObjectsRead`,
   `ObjectStorageObjectsWrite`, `ObjectStorageObjectsDelete`, `ObjectStorageBucketsRead`). Do not give it
   `ObjectStorageFullAccess` or bucket write/delete, which would let the key change the bucket.
4. **Give lore the bucket**: endpoint `https://s3.fr-par.scw.cloud`, region `fr-par`, the bucket, prefix
   `lore/`, the key's access key id and secret key (`LORE_BACKUPS_ENDPOINT`, `LORE_BACKUPS_REGION`, ...).
5. **Add a lifecycle rule** (bucket > Lifecycle) expiring objects under `lore/` later than "Keep backups
   for" (for example 120 days) and cleaning up incomplete multipart uploads.

### Check it

In the UI: **Manage > Settings > Backups > Test connection**. It writes, reads and tries to remove a small
file, and reports the lock. Expect "Wrote and read a small test file. It could not be removed, because the
bucket's object lock keeps it...": that is the lock working (the file stays until the default retention
ends). Then **Back up now**, or wait up to an hour, and see the backup listed. The same facts are at
`GET /admin/backups` (last backup, last failure, the lock), and `docker compose exec orchestrator
lore-admin backup list` lists the bucket from the host (it reads `LORE_BACKUPS_*` from the environment, so
set the bucket there for it). A warning that object lock is off or has no default retention means step 1 or 2
was missed. A failed backup is recorded in the activity log, shown on the Settings page, and retried at
most every ten minutes.

**What not to do:** do not turn the lock off or loosen it (compliance mode does not allow it anyway), do not
share the bucket's owner credentials with lore, and do not delete the bucket's versioning.

## 7. Restoring

A restore rebuilds the database and every knowledge base's repository from a backup, into an empty data
directory. With the server stopped:

```bash
cd /srv/lore
docker compose stop orchestrator
docker compose run --rm --no-deps orchestrator lore-admin backup list      # needs LORE_BACKUPS_* in .env
docker compose run --rm --no-deps orchestrator lore-admin backup restore lore/lore-backup-2026-12-09T03-00-00-000Z.tar.gz
docker compose up -d
```

`backup restore` takes a key in the bucket or a local file. It refuses a data directory that already has a
database unless you pass `--force`, which replaces it. It verifies each knowledge base's `main` against the
manifest; the browsable checkouts are rebuilt when the server starts. A knowledge base whose repository is
missing is never made up at boot: the server says so in its log and leaves it. Sessions that were open
when the backup was taken come back as records; their workspaces were scratch and are not restored.

To restore on a new server, do sections 1 to 4 (without the first start), put the same `.env` and secret key
in place, restore, then start.

## 8. Where to keep the secret key

Saved secrets (the S3 secret key and the client secrets of sign-in methods saved in the UI) are in the
database only **encrypted** with AES-256-GCM, under `LORE_SECRET_KEY` or, if that is unset, the file
`data/secret.key` that lore creates on first use. **The key is never part of a backup.** Keep it somewhere
else: a password manager or your deployment's secret store, plus the `.env` file. If the server is lost
along with the key:

- the restore still works and the server runs, but every saved secret shows as **needs re-entering**,
  and a sign-in method saved in the UI is off until its secret is typed again;
- methods set in the environment are not affected, since their secrets are in `.env`;
- an administrator enters the secrets again in Settings (the backup secret key first, or backups stay off).

To make the key survive restarts and be rotatable on purpose, prefer `LORE_SECRET_KEY` in `.env` over the
generated file. A changed key makes existing saved secrets unreadable in the same way, so change it only
with a plan to re-enter them.

## 9. If the last administrator is lost

The break-glass is inside the server's container, with direct database access:

```bash
docker compose exec orchestrator lore-admin user create alice@example.com --admin   # a new administrator
docker compose exec orchestrator lore-admin user admin alice@example.com            # or make an existing person one
docker compose exec orchestrator lore-admin user admin alice@example.com --off      # and the reverse
docker compose exec orchestrator lore-admin user list
```

Then sign in as that person with a method that is on. The name given is an email address for a person.
If no administrator exists at all, the server prints a setup code at its next start (section 4).

## 10. Upgrading from the first version

A first-version server (one repository `knowledge.git`, users with tokens) is upgraded **in place, the
first time the new version starts on its data directory**. Nothing is exported or re-entered. The details
are in `spec/02-session-lifecycle.md`, "Upgrading from the first version". On the host:

1. **Take a backup of the data directory yourself** (`tar czf ~/lore-data-v1.tar.gz -C /srv/lore data`).
   lore also writes `upgrade-from-v1.tar.gz` into the data directory first.
2. **Stop the old server** (`docker compose down`) and remove what it left: the firewall rule and the
   network of the old sandboxes: `sudo ufw delete deny in on lore-net` (by specification, never by
   number) and `docker network rm lore-net` if `docker network ls` still shows it.
3. Pull the new release (`git pull`), set `LORE_VERSION`, and complete `.env` as in section 5, including
   `LORE_SIGNIN_METHODS` and, if you want a name other than `Knowledge` for the old repository,
   `LORE_FIRST_KNOWLEDGE_BASE` (and `LORE_FIRST_KNOWLEDGE_BASE_SLUG`). Remove `LORE_REMOTE_*` settings.
4. `docker compose pull && docker compose up -d --remove-orphans`, and watch the log
   (`docker compose logs -f orchestrator`) for the upgrade report.
5. Because the old users become people, those whose name was not an email address are shown as needing one:
   add their addresses in Manage > People. At least one administrator must have an address to sign in; if none
   does, use the break-glass of section 9. Old tokens keep working and show on each person's page under
   Connected apps.
6. Remove the old backup timer if it is still installed: `sudo systemctl disable --now lore-backup.timer`,
   and delete `/etc/systemd/system/lore-backup.*` and `/etc/lore/backup.env`. Set up the bucket (section 6).

**Never start a first-version server beside a running one on the same Docker daemon**: it does not label its
sandboxes and removes every sandbox it does not know.

## 11. How people and agents sign in

- **People** sign in with a browser (OpenID Connect) and get a cookie session for a week. **Agents** connect
  as a person by the MCP authorization flow: the client opens `/connect` after a sign-in, the person approves,
  and no token is copied by hand. Disabling the person or removing a grant stops the app at once.
- **Machine accounts** (a bot that belongs to nobody) use bearer tokens, made in Manage > People.
- **A gateway** that passes on each caller's own token is added in Manage > Settings > Gateways with its
  issuer address, audience and the token field holding the email; lore verifies the token itself.
- **A login proxy** that already authenticates people and names them in a header is the alternative for
  private networks. In `.env`:

  ```
  LORE_AUTH_TRUSTED_HEADER=X-Forwarded-Email
  LORE_AUTH_TRUSTED_PROXIES=172.18.0.1
  ```

  A request from a listed address carrying the header is the person it names: lowercased, an email
  address that **must already be on the People list**. Nobody is created by the header; an unknown address, a
  machine account or a disabled person gets 401. The same header from any other address is refused with 401,
  never trusted and never ignored. A lore token beside it decides instead.

  The list is the address the orchestrator sees the proxy connect from. With the compose file, a proxy on
  the host arrives through Docker's port mapping as the gateway of the compose network; send one request
  with the header and read the refusal, which names the address:

  ```bash
  curl -s http://127.0.0.1:8480/me -H 'X-Forwarded-Email: probe@example.com'
  ```

  **The proxy must be the only route in.** Bind the orchestrator to localhost
  (`LORE_PUBLIC_BIND=127.0.0.1`) or to a network only the proxy is on, make sure the proxy overwrites the
  header on every request, and list exact addresses, never ranges. Anything else on the host that can open a
  connection to port 8480 arrives from the same gateway address as the proxy.

## 12. Several servers on one Docker daemon

A staging copy beside the real server is safe when each has its own data directory, port and `LORE_INSTANCE`
(a name, by default made from the data directory). Every sandbox is labelled with its server's instance and
a server only ever removes its own strays. Give each its own compose project directory, `LORE_PUBLIC_PORT`
and `LORE_HOST_DATA_DIR`. Do not use the same bucket and prefix for both unless you want their backups
mixed; give the copy its own prefix.

## 13. Updating

Set `LORE_VERSION` in `.env` to the new release, then:

```bash
cd /srv/lore && git pull && docker compose pull && docker compose up -d
```

Rolling back is the same with the previous version number (a database migration is not undone; restore a
backup if one went wrong). Sessions that are active during the restart keep their containers; the
orchestrator reconciles them at boot.

## If you lock yourself out

The host firewall is ufw with default deny. If a rule change ever removes the SSH allow, use the provider's
rescue system: boot into it (at Hetzner, "enable rescue" with your key and reset the server), mount the root
partition, set `ENABLED=no` in `/etc/ufw/ufw.conf`, disable rescue, reset again. The provider-level firewall
still limits the server to 22, 80 and 443 meanwhile. Then rebuild the rules in order: `ufw --force reset`,
defaults, the three allows, `enable`. Never delete rules by number in a loop; numbers shift after each
delete.

## What is exposed

Only Caddy listens on the internet, on 80 and 443. The orchestrator binds to localhost. Sandboxes have **no
network at all** (`--network none`): no bridge, no route out, no route to the host's SSH or Caddy, no
credential, so there is no firewall rule to maintain for them. Every request carries a cookie from a sign-in,
an app's access token, a machine account's bearer token or a gateway's token, or, with a login proxy
configured (section 11), the proxy's identity header from the proxy's own address. The orchestrator itself
runs with the Docker socket mounted, which is root-equivalent on the host; this is the documented trade-off
in `spec/01-architecture.md`, acceptable because the people who can reach it were added by an administrator
and nothing they run executes outside a sandbox.


## Facing the internet: checklist

- Set `LORE_SERVER_PUBLIC_URL` to your `https://` address before the first sign-in; without it only `localhost` works, and plain `http` is refused elsewhere.
- Keep lore's port off the internet: only the proxy (Caddy) reaches it. `LORE_TRUST_PROXY` (default: private addresses) says which peers may tell lore a client's address; set it to the proxy's address if lore is reachable by other private peers.
- Caddy sets `Strict-Transport-Security` (see `Caddyfile.example`); lore sets `Cache-Control: no-store` and, over https, the `__Host-` session cookie.
- Leave `LORE_RATE_LIMIT_SCALE` unset. If you do not want apps to register themselves (new MCP clients cannot connect then), turn off `oauth.registration_enabled` in Settings.
- `LORE_MAX_COMMIT_MB` bounds what one session may commit (default 200); put the data directory on a volume with room.
- A first start on a bare IP address cannot sign in until `LORE_SERVER_PUBLIC_URL` is set: the setup page says so, and so does `/setup/status` (`problem`).
- A session whose files could not be committed (a very large file, a git error) is kept on the server and flagged, never removed automatically; an administrator decides.
