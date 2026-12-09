#!/usr/bin/env node
/**
 * lore-admin: bootstrap administration with direct database access.
 * Run inside the orchestrator container; needs LORE_DATA_DIR, nothing else.
 *
 *   lore-admin user create <name> [--admin]
 *   lore-admin user list
 *   lore-admin user admin <name> [--off]   grant (or remove) the admin flag
 *   lore-admin token create <user> <label>
 *   lore-admin token restore <id>         lift a revocation, e.g. of a proxy credential
 *   lore-admin backup list                the backups in the bucket (LORE_BACKUPS_* in the environment)
 *   lore-admin backup restore <file|key> [--force]
 *                                         rebuild LORE_DATA_DIR from a backup: a local file, or a key in the
 *                                         bucket. Stop the server first. The secret key is not in a backup.
 */
import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { parseArgs } from "node:util";
import { ConfigModule } from "./modules/config";
import { DatabaseModule } from "./modules/database";
import { UsersService } from "./modules/auth";
import { TokensService } from "./modules/auth";

@Module({ imports: [ConfigModule, DatabaseModule], providers: [UsersService, TokensService] })
class AdminModule {}

function usage(): never {
  process.stderr.write("usage: lore-admin (user create <name> [--admin] | user list | user admin <name> [--off] | token create <user> <label> | token restore <id> | backup list | backup restore <file|key> [--force])\n");
  process.exit(104);
}

/** Backups need no database (a restore is made for the day there is none), so they run before the application context is built. */
async function backupCommand(sub: string | undefined, rest: string[]) {
  const { restoreArchive, clientFor, getToFile, listVersions } = await import("./modules/backups");
  const { envName } = await import("./modules/settings/registry");
  const env = (k: string) => process.env[envName(`backups.${k}`)] ?? "";
  const s3 = { endpoint: env("endpoint") || undefined, region: env("region") || undefined, bucket: env("bucket"), prefix: env("prefix") || "lore/", access_key_id: env("access_key_id"), secret_access_key: env("secret_access_key") };
  const needS3 = () => { if (!s3.bucket || !s3.access_key_id || !s3.secret_access_key) { process.stderr.write("lore-admin: set LORE_BACKUPS_BUCKET, LORE_BACKUPS_ACCESS_KEY_ID and LORE_BACKUPS_SECRET_ACCESS_KEY (and LORE_BACKUPS_ENDPOINT if not AWS)\n"); process.exit(104); } };
  if (sub === "list") {
    needS3();
    for (const o of await listVersions(clientFor(s3), s3.bucket, s3.prefix)) if (/lore-backup-.*\.tar\.gz$/.test(o.key)) console.log(`${o.modified.toISOString()}  ${String(o.size).padStart(10)}  ${o.key}`);
  } else if (sub === "restore") {
    const { values, positionals } = parseArgs({ args: rest, options: { force: { type: "boolean" } }, allowPositionals: true });
    if (!positionals[0]) usage();
    const dataDir = process.env.LORE_DATA_DIR ?? "/srv/lore";
    let file = positionals[0];
    let tmp: string | undefined;
    if (!(await import("node:fs")).existsSync(file)) {
      needS3();
      const os = await import("node:os"); const path = await import("node:path");
      tmp = path.join(os.tmpdir(), `lore-restore-${Date.now()}.tar.gz`);
      await getToFile(clientFor(s3), s3.bucket, file, tmp);
      file = tmp;
    }
    try {
      const m = await restoreArchive({ archive: file, dataDir, force: !!values.force });
      console.log(`restored ${m.knowledge_bases.length} knowledge base(s) from ${m.created_at} into ${dataDir}`);
      console.log("The key that decrypts saved secrets is not in a backup: put LORE_SECRET_KEY (or secret.key) back, or enter the secrets again in Settings.");
    } finally { if (tmp) (await import("node:fs")).rmSync(tmp, { force: true }); }
  } else usage();
}

async function main() {
  const [group, sub, ...rest] = process.argv.slice(2);
  if (group === "backup") {
    try { await backupCommand(sub, rest); }
    catch (e: any) { process.stderr.write(`lore-admin: ${e?.message ?? String(e)}\n`); process.exit(1); }
    return;
  }
  const ctx = await NestFactory.createApplicationContext(AdminModule, { logger: false });
  const users = ctx.get(UsersService);
  const tokens = ctx.get(TokensService);
  try {
    if (group === "user" && sub === "create") {
      const { values, positionals } = parseArgs({ args: rest, options: { admin: { type: "boolean" } }, allowPositionals: true });
      if (!positionals[0]) usage();
      const u = users.create(positionals[0], !!values.admin);
      console.log(`${u.id}  ${u.name}${u.is_admin ? "  admin" : ""}`);
    } else if (group === "user" && sub === "list") {
      for (const u of users.list()) console.log(`${u.id}  ${u.name}${u.is_admin ? "  admin" : ""}`);
    } else if (group === "user" && sub === "admin") {
      const { values, positionals } = parseArgs({ args: rest, options: { off: { type: "boolean" } }, allowPositionals: true });
      if (!positionals[0]) usage();
      const u = users.byName(positionals[0]);
      if (!u) { process.stderr.write(`lore-admin: no user '${positionals[0]}'\n`); process.exit(104); }
      users.setAdmin(u.id, !values.off);
      console.log(`${u.id}  ${u.name}${values.off ? "" : "  admin"}`);
    } else if (group === "token" && sub === "restore") {
      if (!rest[0]) usage();
      if (!tokens.restore(rest[0])) { process.stderr.write(`lore-admin: no revoked token '${rest[0]}'\n`); process.exit(104); }
      console.log(`${rest[0]}  restored`);
    } else if (group === "token" && sub === "create") {
      const [userName, label] = rest;
      if (!userName || !label) usage();
      const u = users.byName(userName);
      if (!u) { process.stderr.write(`lore-admin: no user '${userName}'\n`); process.exit(104); }
      console.log(tokens.create(u.id, label).token);
    } else usage();
  } catch (e: any) {
    process.stderr.write(`lore-admin: ${e?.response?.error?.message ?? e?.message ?? String(e)}\n`);
    process.exit(1);
  } finally {
    await ctx.close();
  }
}
main();
