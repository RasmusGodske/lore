import { Injectable, Logger } from "@nestjs/common";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ConfigService } from "../config";
import { DatabaseService, now } from "../database";

const run = promisify(execFile);
const git = (args: string[], env: NodeJS.ProcessEnv = {}) => run("git", ["-c", "safe.directory=*", ...args], { env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });

export interface UpgradeReport { slug: string; users: number; needing_email: number; open_sessions_kept: { session: string; branch: string | null }[]; backup: string }

const slugOf = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const validEmail = (e: string) => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) && e.length <= 128;

/**
 * Upgrading a server of the first version in place. Detected by its single repository `<data>/knowledge.git`.
 * Nothing is thrown away and nobody is locked out:
 *  - the one repository becomes the first knowledge base, named by `LORE_FIRST_KNOWLEDGE_BASE` (default "Knowledge"), with its whole history;
 *  - every user becomes a person (an email-shaped name is their address; any other name is kept and shown as needing one: nobody is guessed
 *    to be a machine account) and gets Read & write on it, as they had; their tokens keep working;
 *  - a session still open is closed and what it holds (committed, unpushed and uncommitted changes) is kept on `unmerged/<session>` and flagged, as a conflict is;
 *  - a copy of the old database and repository is written first, as `<data>/upgrade-from-v1.tar.gz`.
 * Safe to run again: it picks up where it stopped.
 */
@Injectable()
export class LegacyUpgradeService {
  private readonly log = new Logger(LegacyUpgradeService.name);
  constructor(private readonly config: ConfigService, private readonly db: DatabaseService) {}

  get legacyRepo() { return path.join(this.config.dataDir, "knowledge.git"); }
  needed(): boolean { return fs.existsSync(path.join(this.legacyRepo, "HEAD")); }

  async run(): Promise<UpgradeReport | null> {
    if (!this.needed()) return null;
    const conn = this.db.conn;
    const existing = conn.prepare("SELECT slug FROM knowledge_bases ORDER BY created_at LIMIT 1").get() as { slug: string } | undefined;
    const name = process.env.LORE_FIRST_KNOWLEDGE_BASE?.trim() || "Knowledge";
    const slug = existing?.slug ?? (process.env.LORE_FIRST_KNOWLEDGE_BASE_SLUG?.trim() || slugOf(name) || "knowledge");
    this.log.warn(`upgrading a server of the first version in place: the repository becomes the knowledge base '${slug}'`);

    const backup = path.join(this.config.dataDir, "upgrade-from-v1.tar.gz");
    if (!fs.existsSync(backup)) await this.backup(backup); // as it was, before anything is changed
    this.sanitize(this.legacyRepo);

    const kept: UpgradeReport["open_sessions_kept"] = [];
    let kbId = (conn.prepare("SELECT id FROM knowledge_bases WHERE slug = ?").get(slug) as { id: string } | undefined)?.id;
    if (!kbId) {
      kbId = `kb${Math.random().toString(36).slice(2, 8)}`;
      conn.exec("BEGIN");
      try {
        conn.prepare("INSERT INTO knowledge_bases (id, slug, name, description, created_at) VALUES (?, ?, ?, ?, ?)").run(kbId, slug, name, "", now());
        conn.exec("UPDATE users SET email = name WHERE email IS NULL AND name LIKE '%@%'");
        for (const u of conn.prepare("SELECT id, name, email FROM users").all() as { id: string; name: string; email: string | null }[]) {
          if (u.email && !validEmail(u.email.toLowerCase())) conn.prepare("UPDATE users SET email = NULL WHERE id = ?").run(u.id);
          conn.prepare("INSERT OR IGNORE INTO grants (user_id, kb_id, level) VALUES (?, ?, 'write')").run(u.id, kbId);
        }
        // every earlier session belongs to the first knowledge base; what each one became is read from its audit trail
        conn.prepare("UPDATE sessions SET kb_id = ? WHERE kb_id IS NULL").run(kbId);
        conn.exec(`UPDATE sessions SET changes = CASE
            WHEN state IN ('created','active') THEN 'open'
            WHEN EXISTS (SELECT 1 FROM audit_events e WHERE e.session_id = sessions.id AND e.op = 'push' AND json_extract(e.extra, '$.result') = 'accepted') THEN 'committed'
            ELSE 'none' END`);
        conn.exec("COMMIT");
      } catch (e) { conn.exec("ROLLBACK"); throw e; }
    }

    // Open sessions: keep their work on a side branch, in the repository where it will live.
    for (const s of conn.prepare("SELECT s.id, s.purpose, s.base_commit, s.workspace, s.user_id FROM sessions s WHERE s.state IN ('created','active')").all() as { id: string; purpose: string | null; base_commit: string | null; workspace: string; user_id: string }[]) {
      kept.push({ session: s.id, branch: await this.keepOpenSession(s, kbId) });
    }

    // The repository moves last; if we stop before this, the next start finds the work above done and does only this.
    const target = path.join(this.config.dataDir, "kb", `${slug}.git`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) throw new Error(`${target} already exists next to the old repository ${this.legacyRepo}; refusing to guess which is right`);
    fs.renameSync(this.legacyRepo, target);
    fs.rmSync(path.join(this.config.dataDir, "main"), { recursive: true, force: true }); // the old browsable checkout; checkouts/<slug> replaces it

    const users = (conn.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    const needing = (conn.prepare("SELECT COUNT(*) AS n FROM users WHERE email IS NULL AND kind = 'person'").get() as { n: number }).n;
    this.log.warn(`upgrade done: ${users} user(s) kept (${needing} still need an email address), ${kept.length} open session(s) kept on side branches; a copy of the old data is ${backup}`);
    return { slug, users, needing_email: needing, open_sessions_kept: kept, backup };
  }

  /**
   * The orchestrator runs git in this repository as root, so before it runs any: keep none of the old hooks and none of the old
   * configuration (a hook, or a setting such as core.fsmonitor, would run); write the known set, as for a new knowledge base.
   */
  private sanitize(repo: string) {
    fs.rmSync(path.join(repo, "hooks"), { recursive: true, force: true });
    fs.mkdirSync(path.join(repo, "hooks"));
    fs.writeFileSync(path.join(repo, "config"), "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = true\n[receive]\n\tdenyDeletes = true\n");
  }

  private async backup(file: string) {
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), "lore-v1-backup-"));
    try {
      this.db.conn.exec(`VACUUM INTO '${path.join(stage, "lore.db").replace(/'/g, "''")}'`);
      await run("cp", ["-a", this.legacyRepo, path.join(stage, "knowledge.git")]);
      await run("tar", ["-czf", file, "-C", stage, "."]);
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  }

  /** One commit of everything the workspace holds, on `unmerged/<session>`; the session is closed and flagged. The workspace's own .git is not read. */
  private async keepOpenSession(s: { id: string; purpose: string | null; base_commit: string | null; workspace: string; user_id: string }, kbId: string): Promise<string | null> {
    const conn = this.db.conn;
    const owner = conn.prepare("SELECT COALESCE(email, name) AS who, email FROM users WHERE id = ?").get(s.user_id) as { who: string; email: string | null } | undefined;
    const email = owner?.email ?? `${owner?.who ?? "unknown"}@lore.invalid`;
    let branch: string | null = null; let sha: string | null = null;
    // the row stores the path as the old server saw it; the workspace lives under this data directory
    const workspace = this.config.workspacePath(s.id);
    if (s.base_commit && fs.existsSync(workspace)) {
      const repo = this.legacyRepo; const idx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lore-keep-")), "index");
      const env = { GIT_INDEX_FILE: idx, GIT_WORK_TREE: workspace, GIT_AUTHOR_NAME: email, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: email, GIT_COMMITTER_EMAIL: email };
      try {
        const g = async (...a: string[]) => (await git(["--git-dir", repo, ...a], env)).stdout.trim();
        await g("read-tree", s.base_commit); await g("add", "-A", "--", ".");
        const tree = await g("write-tree");
        if (tree !== await g("rev-parse", `${s.base_commit}^{tree}`)) {
          const subject = (s.purpose?.split("\n")[0].trim() || `Session ${s.id}`).slice(0, 200);
          sha = await g("commit-tree", tree, "-p", s.base_commit, "-m", `${subject}\n\nKept at the upgrade, when the session was still open.\n\nLore-Session: ${s.id}`);
          branch = `unmerged/${s.id}`;
          await g("update-ref", `refs/heads/${branch}`, sha);
        }
      } finally { fs.rmSync(path.dirname(idx), { recursive: true, force: true }); }
    }
    conn.prepare("UPDATE sessions SET state = 'closed', closed_at = ?, close_reason = 'closed by the upgrade', changes = ?, commit_sha = ?, unmerged_branch = ?, kb_id = ? WHERE id = ?")
      .run(now(), branch ? "unmerged" : "none", sha, branch, kbId, s.id);
    if (branch) fs.rmSync(workspace, { recursive: true, force: true });
    return branch;
  }
}
