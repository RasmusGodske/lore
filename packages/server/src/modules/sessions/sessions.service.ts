import { Injectable, Logger } from "@nestjs/common";
import type { Readable } from "node:stream";
import { SessionsRepository, SessionRecord, SessionRow, SessionState } from "./sessions.repository";
import { ConfigService } from "../config";
import { DockerService } from "../docker";
import { GitRepoService } from "../git";
import { AuditService } from "../audit";
import { shortId, UsersService, AppsService } from "../auth";
import { RateLimiter, TransportError, badRequest, forbidden, ipBucket, sessionNotFound } from "../api";
import type { Principal } from "../auth";
import { AccessService, KnowledgeBasesService } from "../knowledge";
import { SettingsService } from "../settings";
import { ActivityService } from "../activity";
import { now } from "../database";
import type { SessionDto, ExecResultDto } from "./dto";

export interface ExecOptions { cwd?: string; timeoutMs?: number; stdin?: Readable }

export const toSessionDto = (r: SessionRecord): SessionDto => ({
  id: r.id, state: r.state, knowledge_base: r.kb_slug, grant: r.read_only ? "read" : "write", changes: r.changes,
  unmerged_branch: r.changes === "unmerged" ? r.unmerged_branch : null, commit: r.commit_sha,
  branch: r.branch, user: r.user_name, user_id: r.user_id, user_email: r.user_email ?? r.user_name, token_label: r.token_label,
  purpose: r.purpose, read_only: !!r.read_only, base_commit: r.base_commit,
  created_at: r.created_at, last_activity_at: r.last_activity_at, closed_at: r.closed_at, close_reason: r.close_reason,
});

/** The session lifecycle: create, exec, close, reap, reconcile. See spec 02. */
@Injectable()
export class SessionsService {
  private readonly log = new Logger(SessionsService.name);

  constructor(
    private readonly repo: SessionsRepository,
    private readonly config: ConfigService,
    private readonly docker: DockerService,
    private readonly git: GitRepoService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly kbs: KnowledgeBasesService,
    private readonly users: UsersService,
    private readonly settings: SettingsService,
    private readonly activity: ActivityService,
    private readonly apps: AppsService,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * A session that does not exist for this caller: it is "not found" whether it is missing or someone else's, and a caller who keeps
   * asking after ids that are not theirs is slowed down (the ids are short).
   */
  private miss(p: Principal, id: string): never {
    this.limiter.enforce(`session-miss:${ipBucket(p.ip)}`, 30, 60_000, "requests for sessions that are not yours");
    throw sessionNotFound(id);
  }

  touch(id: string): void { this.repo.touch(id); }

  counts(): { active: number; total: number } { return this.repo.counts(); }

  get(id: string): SessionDto {
    const s = this.repo.get(id);
    if (!s) throw new TransportError(102, `session '${id}' not found`, 404);
    return toSessionDto(s);
  }

  /** One session, for its owner or an administrator; anyone else gets "not found". */
  getFor(p: Principal, id: string): SessionDto {
    let s: SessionDto;
    try { s = this.get(id); } catch { this.miss(p, id); }
    if (s.user_id !== p.user.id && !p.user.is_admin) this.miss(p, id);
    return s;
  }

  /** Sessions a page at a time. Everyone gets their own; an administrator may ask for everyone's. */
  search(p: Principal, f: { scope: "mine" | "all"; person?: string; state?: "open" | "closed"; kb?: string; changes?: string; from?: string; to?: string; page: number; perPage: number }) {
    const all = f.scope === "all" && !!p.user.is_admin;
    const r = this.repo.search({ ...f, userId: all ? undefined : p.user.id, person: all ? f.person : undefined });
    return { items: r.items.map(toSessionDto), total: r.total };
  }

  /**
   * What a session printed is the knowledge base's content, so it is for the session's owner, and for an administrator only if they
   * have access to that knowledge base themselves (being an administrator gives none).
   */
  requireContentAccess(p: Principal, id: string): SessionDto {
    const s = this.getFor(p, id);
    if (s.user_id === p.user.id) return s;
    const row = this.repo.get(id);
    const kb = row?.kb_id ? this.kbs.byId(row.kb_id) : undefined;
    if (!kb || !this.access.levelFor(p.user, kb)) throw forbidden("what a session printed is the knowledge base's content: you need access to that knowledge base to read it");
    return s;
  }

  list(opts: { all?: boolean; userId?: string } = {}): SessionDto[] {
    return this.repo.list(opts).map(toSessionDto);
  }

  async create(p: Principal, meta: { knowledge_base: string; purpose?: string; read_only?: boolean; branch?: string }): Promise<SessionDto> {
    const kb = this.access.require(p.user, meta.knowledge_base, "read");
    if (kb.archived_at) throw badRequest(`'${kb.slug}' is archived; nothing can be opened on it`);
    const readOnly = kb.level === "read" || !!meta.read_only;
    if (meta.branch) await this.checkFixable(p, kb.slug, meta.branch, kb.level);
    await this.docker.ping();
    const id = shortId(6);
    this.repo.insert({
      id, branch: `session/${id}`, workspace: this.config.workspacePath(id),
      user_id: p.user.id, token_id: p.token.id, created_ip: p.ip, purpose: meta.purpose ?? null,
      read_only: readOnly ? 1 : 0, kb_id: kb.id, source_branch: meta.branch ?? null,
    });
    try {
      const { baseCommit } = await this.git.prepareWorkspace(kb.slug, id, meta.branch ?? "main");
      const containerId = await this.docker.startSandbox(id);
      this.repo.setState(id, "active", { base_commit: baseCommit, container_id: containerId });
      this.audit.record({ session_id: id, op: "create", ...this.actor(p), extra: { knowledge_base: kb.slug, purpose: meta.purpose, base_commit: baseCommit, read_only: readOnly, branch: meta.branch } });
      this.log.log(`session ${id} created for ${p.user.name}/${p.token.label} on ${kb.slug}`);
      return this.get(id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.repo.setState(id, "failed", { closed_at: now(), close_reason: `create failed: ${msg}` });
      this.audit.record({ session_id: id, op: "fail", ...this.actor(p), extra: { error: msg } });
      this.git.deleteWorkspace(id);
      throw e instanceof TransportError ? e : new TransportError(100, msg, 502);
    }
  }

  /** A side branch may be opened by the person whose session it came from, or an admin, who also has write access. */
  private async checkFixable(p: Principal, slug: string, branch: string, level: string) {
    const origin = this.repo.byUnmergedBranch(branch);
    if (!origin || origin.kb_slug !== slug) throw badRequest(`'${branch}' is not a side branch waiting to be fixed in '${slug}'`);
    if (level !== "write") throw forbidden("fixing a side branch needs Read & write access");
    if (origin.user_id !== p.user.id && !p.user.is_admin) throw forbidden(`'${branch}' belongs to ${origin.user_name}'s session; only they or an admin may fix it`);
  }

  async exec(p: Principal, id: string, command: string, opts: ExecOptions = {}): Promise<ExecResultDto> {
    const s = this.requireActive(id, p);
    // A session acts as its person and only they drive it: an administrator may look at it and end it, never type into it.
    if (s.user_id !== p.user.id) { if (!p.user.is_admin) this.miss(p, id); throw forbidden("an administrator may end a session but only its owner may run commands in it"); }
    // Access is asked on every call, here too: when the person loses their grant, or the knowledge base is archived, the session ends.
    const kb = s.kb_id ? this.kbs.byId(s.kb_id) : undefined;
    if (!kb || kb.archived_at || !this.access.levelFor(p.user, kb)) {
      await this.teardown(s, "closed", "the person's access to this knowledge base ended");
      throw sessionNotFound(id);
    }
    if (typeof command !== "string" || command.length === 0) throw badRequest("command must be a non-empty string");
    const cwd = this.resolveCwd(opts.cwd);
    const env = this.config.env;
    const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? env.LORE_EXEC_DEFAULT_TIMEOUT_MS, 1000), env.LORE_EXEC_MAX_TIMEOUT_MS);
    const base = { session_id: id, op: "exec" as const, cmd: command, cwd: opts.cwd, ...this.actor(p) };
    try {
      const r = await this.docker.exec({ containerId: s.container_id!, command, cwd, timeoutMs, stdin: opts.stdin });
      this.repo.touch(id);
      this.audit.record({ ...base, exit_code: r.exitCode, duration_ms: r.durationMs, stdout: r.stdout, stderr: r.stderr, stdin: r.stdinHead, stdin_bytes: r.stdinBytes, truncated: r.truncated });
      return { stdout: r.stdout.toString("utf8"), stderr: r.stderr.toString("utf8"), exit_code: r.exitCode, duration_ms: r.durationMs, stdin_bytes: r.stdinBytes, truncated: r.truncated };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.audit.record({ ...base, extra: { transport_error: msg, code: e instanceof TransportError ? e.code : undefined } });
      if (e instanceof TransportError && e.code === 100 && !(await this.docker.isRunning(s.container_id!))) {
        // The workspace is intact on disk; only the container is gone. Commit what is there rather than lose it.
        this.audit.record({ session_id: id, op: "fail", ...this.actor(p), extra: { error: "sandbox container died" } });
        await this.teardown(s, "closed", "the sandbox died; what it held was committed", {}, ["active"]).catch(() => undefined);
      }
      throw e;
    }
  }

  async close(p: Principal, id: string): Promise<SessionDto> {
    const s = this.repo.get(id);
    if (!s || (s.state !== "active" && s.state !== "created")) this.miss(p, id);
    // The check lives here, not only in the HTTP route: every way in (the API, MCP) ends a session through this method.
    if (s!.user_id !== p.user.id && !p.user.is_admin) this.miss(p, id);
    if (!(await this.teardown(s!, "closed", "closed by caller", this.actor(p)))) this.miss(p, id);
    return this.get(id);
  }

  /**
   * Keep what the activity setting says: sessions, their commands and the other activity older than the retention (default a year)
   * are removed. What the knowledge base's own history holds (the commits) is never touched.
   */
  purgeOld(): { events: number; sessions: number; activity: number } {
    const days = this.settings.get<number>("activity.retention_days") ?? 365;
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    this.apps.purgeUnusedClients();
    const events = this.audit.purgeEndedBefore(cutoff);
    return { events, sessions: this.repo.purgeEndedBefore(cutoff), activity: this.activity.purgeBefore(cutoff) };
  }

  /** Sessions idle past the timeout are closed like any other: their changes are committed. */
  async reapIdle(): Promise<number> {
    const cutoff = new Date(Date.now() - this.settings.get<number>("sessions.idle_minutes")! * 60_000).toISOString();
    const rows = this.repo.idleSince(cutoff);
    for (const s of rows) {
      try { await this.teardown(s, "expired", `idle since ${s.last_activity_at}`); }
      catch (e) { this.log.error(`reap of ${s.id} failed: ${String(e)}`); }
    }
    // Workspaces of failed sessions are kept for an operator to inspect, for a day.
    const keep = new Date(Date.now() - 24 * 3_600_000).toISOString();
    for (const s of this.repo.endedBefore(keep)) this.git.deleteWorkspace(s.id);
    return rows.length;
  }

  /** On boot: a live session whose container is gone is marked failed; a stray container is removed. */
  async reconcile(): Promise<void> {
    const live = await this.docker.listSandboxes();
    for (const s of this.repo.liveRows()) {
      const cid = live.get(s.id);
      if (cid && (await this.docker.isRunning(cid))) {
        if (s.container_id !== cid) this.repo.setState(s.id, "active", { container_id: cid });
        continue;
      }
      this.audit.record({ session_id: s.id, op: "fail", extra: { error: "container missing at orchestrator boot" } });
      await this.teardown(s, "closed", "the sandbox was gone when the server started; what it held was committed", {}, ["active", "created", "closing"]).catch(() => undefined);
      this.log.warn(`session ${s.id}: container missing at boot; its workspace was committed`);
    }
    for (const [sid, cid] of live) {
      const s = this.repo.get(sid);
      if (!s || (s.state !== "active" && s.state !== "created")) {
        await this.docker.removeSandbox(cid).catch(() => undefined);
        this.log.warn(`removed stray sandbox for session ${sid}`);
      }
    }
  }

  /**
   * End a session: stop its sandbox, commit what it left as the person and land it, then remove the
   * workspace. If committing fails the workspace stays, the session is marked failed and an operator
   * can look at it.
   */
  private async teardown(s: SessionRow, state: "closed" | "expired", reason: string, actor: Record<string, string | undefined> = {}, from: SessionState[] = ["active", "created"]): Promise<boolean> {
    if (!this.repo.claim(s.id, from)) return false; // someone else is ending it
    this.audit.record({ session_id: s.id, op: state === "closed" ? "close" : "reap", ...actor, extra: { reason } });
    if (s.container_id) {
      try { await this.docker.removeSandbox(s.container_id); }
      catch (e) { this.log.warn(`failed to remove sandbox of ${s.id}: ${String(e)}`); }
    }
    let note: string | undefined;
    try {
      note = await this.commit(s);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.audit.record({ session_id: s.id, op: "fail", extra: { error: `committing failed: ${msg}` } });
      this.repo.setChanges(s.id, "failed");
      this.repo.setState(s.id, "failed", { closed_at: now(), close_reason: `${reason}; committing failed: ${msg}` });
      this.log.error(`session ${s.id}: committing failed, workspace kept (never removed automatically): ${msg}`);
      return true;
    }
    this.git.deleteWorkspace(s.id);
    this.repo.setState(s.id, state, { closed_at: now(), close_reason: note ? `${reason}; kept on a side branch: ${note}` : reason });
    this.log.log(`session ${s.id} ${state}: ${reason}`);
    return true;
  }

  /** Commit the workspace as the session's person, if they may still write; flag a commit that could not be merged. */
  private async commit(s: SessionRow): Promise<string | undefined> {
    const kb = s.kb_id ? this.kbs.byId(s.kb_id) : undefined;
    const user = this.users.byId(s.user_id);
    if (!kb || !user || s.read_only || !s.base_commit) { this.repo.setChanges(s.id, "none"); return; }
    if (this.access.levelFor(user, kb) !== "write") {
      this.audit.record({ session_id: s.id, op: "commit", extra: { result: "discarded", reason: "the person no longer has write access" } });
      this.repo.setChanges(s.id, "none");
      return;
    }
    const email = user.email ?? `${user.name}@lore.invalid`;
    const subject = (s.purpose?.split("\n")[0].trim() || `Session ${s.id}`).slice(0, 200);
    const message = `${subject}\n\nLore-Session: ${s.id}`;
    const r = await this.git.commitAndLand({ slug: kb.slug, sessionId: s.id, workspace: s.workspace, baseCommit: s.base_commit, email, message });
    if (r.kind === "none") { this.repo.setChanges(s.id, "none"); return; }
    if (r.kind === "landed") {
      this.repo.setChanges(s.id, "committed", { commit_sha: r.sha });
      this.audit.record({ session_id: s.id, op: "commit", extra: { result: "landed", commit: r.sha, author: email } });
      if (s.source_branch) {
        await this.git.deleteBranch(kb.slug, s.source_branch);
        const origin = this.repo.byUnmergedBranch(s.source_branch);
        if (origin) this.repo.setChanges(origin.id, "fixed");
      }
      return;
    }
    this.repo.setChanges(s.id, "unmerged", { commit_sha: r.sha, unmerged_branch: r.branch });
    this.audit.record({ session_id: s.id, op: "unmerged", extra: { branch: r.branch, commit: r.sha, author: email, reason: r.reason } });
    return r.reason;
  }

  private requireActive(id: string, p: Principal): SessionRow {
    const s = this.repo.get(id);
    if (!s || s.state !== "active" || !s.container_id) this.miss(p, id);
    if (s!.user_id !== p.user.id && !p.user.is_admin) this.miss(p, id);
    return s;
  }

  private actor(p: Principal) { return { user_id: p.user.id, token_id: p.token.id, remote_ip: p.ip }; }

  private resolveCwd(cwd: string | undefined): string {
    if (!cwd) return "/workspace";
    if (cwd.includes("\0")) throw badRequest("invalid cwd");
    const clean = cwd.replace(/^\/+/, "").replace(/^workspace\/?/, "");
    if (clean.split("/").includes("..")) throw badRequest("cwd must stay inside /workspace");
    return clean ? `/workspace/${clean}` : "/workspace";
  }
}
