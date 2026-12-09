import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ActivityService } from "../activity";
import { ConfigService } from "../config";
import { DatabaseService } from "../database";
import { KnowledgeBasesService } from "../knowledge";
import { SettingsService } from "../settings";
import { badRequest } from "../api";
import { createArchive } from "./archive";
import { clientFor, listVersions, LockInfo, putFile, readLock, remove, S3Settings } from "./s3";

export interface BackupStatus {
  configured: boolean;
  last_backup: { at: string; key: string; bytes: number } | null;
  last_failure: { at: string; message: string } | null;
  lock: (LockInfo & { warning: string | null }) | { error: string } | null;
  interval_hours: number;
  keep_days: number;
}

/** Backups to an S3 bucket: a snapshot every interval, kept for the configured days, never deleted early by lore's own doing. */
@Injectable()
export class BackupsService implements OnModuleInit {
  private readonly log = new Logger(BackupsService.name);
  private running = false;

  constructor(
    private readonly settings: SettingsService, private readonly activity: ActivityService, private readonly db: DatabaseService,
    private readonly kbs: KnowledgeBasesService, private readonly config: ConfigService, private readonly scheduler: SchedulerRegistry,
  ) {}

  onModuleInit() {
    const timer = setInterval(() => void this.tick(), 60_000);
    timer.unref();
    this.scheduler.addInterval("backups", timer);
  }

  /** The S3 settings, or null if backups are not set up (a bucket and a key are the minimum). */
  s3(): S3Settings | null {
    const g = <T>(k: string) => this.settings.get<T>(`backups.${k}`);
    const bucket = g<string>("bucket"); const key = g<string>("access_key_id"); const secret = g<string>("secret_access_key");
    if (!bucket || !key || !secret) return null;
    return { endpoint: g<string>("endpoint") || undefined, region: g<string>("region") || undefined, bucket, prefix: g<string>("prefix") ?? "lore/", access_key_id: key, secret_access_key: secret };
  }

  private require(): S3Settings {
    const s = this.s3();
    if (!s) throw badRequest("backups are not set up: give a bucket, an access key id and a secret access key");
    return s;
  }

  async tick(): Promise<void> {
    const s = this.s3();
    if (!s || this.running) return;
    const hours = this.settings.get<number>("backups.interval_hours") ?? 1;
    const last = this.activity.lastOk("backup");
    if (last && Date.now() - Date.parse(last.ts) < hours * 3_600_000 - 30_000) return;
    // a failed attempt is retried at most every ten minutes
    const failed = this.activity.last("backup-failed");
    if (failed && Date.now() - Date.parse(failed.ts) < 600_000 && (!last || failed.ts > last.ts)) return;
    await this.runNow().catch(() => undefined);
  }

  /** Take a backup now. Records the outcome in the activity log either way. */
  async runNow(): Promise<{ key: string; bytes: number }> {
    const s = this.require();
    if (this.running) throw badRequest("a backup is already running");
    this.running = true;
    const file = path.join(os.tmpdir(), `lore-backup-${randomBytes(4).toString("hex")}.tar.gz`);
    try {
      const keepDays = this.settings.get<number>("backups.keep_days") ?? 90;
      const manifest = await createArchive({ db: this.db.conn, dataDir: this.config.dataDir, slugs: this.kbs.list().map((k) => k.slug), version: this.config.env.LORE_VERSION, out: file });
      const bytes = fs.statSync(file).size;
      const c = clientFor(s);
      // Never upload without knowing the lock: a backup written without its retention is one the bucket would let anyone delete.
      const lock = await readLock(c, s.bucket).catch((e) => { throw new Error(`could not read the bucket's object lock, so nothing was uploaded: ${e instanceof Error ? e.message : String(e)}`); });
      const key = `${s.prefix}lore-backup-${manifest.created_at.replace(/[:.]/g, "-")}.tar.gz`;
      await putFile(c, s, key, file, lock.enabled ? { retainUntil: new Date(Date.now() + keepDays * 86_400_000) } : undefined);
      this.activity.record({ kind: "backup", detail: JSON.stringify({ key, bytes, knowledge_bases: manifest.knowledge_bases.length }) });
      this.log.log(`backup ${key} (${bytes} bytes)`);
      await this.prune(s, keepDays).catch((e) => this.log.warn(`pruning old backups failed: ${String(e)}`));
      return { key, bytes };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.activity.record({ kind: "backup-failed", ok: false, detail: message });
      this.log.error(`backup failed: ${message}`);
      throw e;
    } finally {
      this.running = false;
      fs.rmSync(file, { force: true });
    }
  }

  /** Remove backups older than the setting. A bucket whose lock refuses is not an error: the lock is doing its job. */
  async prune(s: S3Settings, keepDays: number): Promise<{ removed: number; kept_by_lock: number }> {
    const cutoff = Date.now() - keepDays * 86_400_000;
    const c = clientFor(s);
    let removed = 0; let locked = 0;
    for (const o of await listVersions(c, s.bucket, s.prefix)) {
      if (!/lore-backup-.*\.tar\.gz$/.test(o.key) || o.modified.getTime() >= cutoff) continue;
      try { await remove(c, s.bucket, o.key, o.version); removed++; }
      catch (e: any) {
        if (/AccessDenied|ObjectLocked|Forbidden/.test(`${e?.name} ${e?.Code}`)) locked++;
        else throw e;
      }
    }
    if (locked) this.log.log(`${locked} old backup(s) are kept by the bucket's object lock`);
    return { removed, kept_by_lock: locked };
  }

  /** Writes, reads and removes a small file; says what the object lock is. Never throws: the answer is the point. */
  async testConnection(): Promise<{ ok: boolean; message: string; lock: BackupStatus["lock"] }> {
    const s = this.s3();
    if (!s) return { ok: false, message: "Backups are not set up: give a bucket, an access key id and a secret access key.", lock: null };
    const c = clientFor(s);
    const key = `${s.prefix}.lore-connection-test-${randomBytes(4).toString("hex")}`;
    const tmp = path.join(os.tmpdir(), `lore-test-${randomBytes(4).toString("hex")}`);
    fs.writeFileSync(tmp, `lore connection test ${new Date().toISOString()}\n`);
    let message = "Wrote, read and removed a small test file.";
    try {
      await putFile(c, s, key, tmp);
      const back = path.join(os.tmpdir(), `lore-test-back-${randomBytes(4).toString("hex")}`);
      const { getToFile } = await import("./s3");
      await getToFile(c, s.bucket, key, back); fs.rmSync(back, { force: true });
      try { await remove(c, s.bucket, key, null); }
      catch (e: any) {
        if (!/AccessDenied|ObjectLocked|Forbidden/.test(`${e?.name} ${e?.Code}`)) throw e;
        message = "Wrote and read a small test file. It could not be removed, because the bucket's object lock keeps it for its retention period: that is the lock working.";
      }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e), lock: null };
    } finally { fs.rmSync(tmp, { force: true }); }
    return { ok: true, message, lock: await this.lockStatus(s) };
  }

  private async lockStatus(s: S3Settings): Promise<BackupStatus["lock"]> {
    try {
      const l = await readLock(clientFor(s), s.bucket);
      return { ...l, warning: l.enabled && l.mode ? null : "Object lock is off or has no default retention: anyone with the bucket's keys can delete these backups. Turn on object lock in compliance mode (see the deployment guide)." };
    } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  }

  async status(): Promise<BackupStatus> {
    const s = this.s3();
    const ok = this.activity.lastOk("backup"); const bad = this.activity.last("backup-failed");
    const lastOk = ok ? { at: ok.ts, ...(JSON.parse(ok.detail ?? "{}") as { key: string; bytes: number }) } : null;
    const lastBad = bad ? { at: bad.ts, message: bad.detail ?? "" } : null;
    return {
      configured: !!s, last_backup: s ? lastOk : null,
      last_failure: lastBad && (!ok || lastBad.at > ok.ts) ? lastBad : null,
      lock: s ? await this.lockStatus(s) : null,
      interval_hours: this.settings.get<number>("backups.interval_hours") ?? 1, keep_days: this.settings.get<number>("backups.keep_days") ?? 90,
    };
  }

  async list(): Promise<{ key: string; bytes: number; at: string }[]> {
    const s = this.require();
    return (await listVersions(clientFor(s), s.bucket, s.prefix)).filter((o) => /lore-backup-.*\.tar\.gz$/.test(o.key)).map((o) => ({ key: o.key, bytes: o.size, at: o.modified.toISOString() }));
  }
}
