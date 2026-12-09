import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { DatabaseService, now } from "../database";
import { shortId } from "../auth";
import { badRequest, TransportError } from "../api";
import { GitRepoService } from "../git";
import { LegacyUpgradeService } from "../migration";

export type GrantLevel = "read" | "write";
export interface KnowledgeBaseRow { id: string; slug: string; name: string; description: string; created_at: string; archived_at: string | null }
export interface GrantRow { user_id: string; user: string; level: GrantLevel }

export const slugFrom = (name: string) =>
  name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** Knowledge bases and the grants on them. Who may do what is decided in AccessService. */
@Injectable()
export class KnowledgeBasesService implements OnModuleInit {
  private readonly log = new Logger(KnowledgeBasesService.name);
  constructor(private readonly db: DatabaseService, private readonly repos: GitRepoService, private readonly upgrade: LegacyUpgradeService) {}

  /** On boot: every knowledge base has its repository and a current browsable checkout (after a restore, the checkouts are missing). */
  async onModuleInit() {
    await this.upgrade.run(); // a server of the first version becomes this one, before anything looks for knowledge bases
    for (const kb of this.list()) {
      // A missing repository is never made up here: that would hide a lost one behind a fresh empty knowledge base.
      if (!this.repos.exists(kb.slug)) { this.log.error(`the repository of '${kb.slug}' is missing from the data directory; restore it from a backup`); continue; }
      try { await this.repos.ensureRepo(kb.slug); }
      catch (e) { this.log.error(`could not prepare '${kb.slug}': ${e instanceof Error ? e.message : String(e)}`); }
    }
  }

  list(): KnowledgeBaseRow[] {
    return this.db.conn.prepare("SELECT * FROM knowledge_bases ORDER BY name").all() as unknown as KnowledgeBaseRow[];
  }
  bySlug(slug: string): KnowledgeBaseRow | undefined {
    return this.db.conn.prepare("SELECT * FROM knowledge_bases WHERE slug = ?").get(slug) as unknown as KnowledgeBaseRow | undefined;
  }
  byId(id: string): KnowledgeBaseRow | undefined {
    return this.db.conn.prepare("SELECT * FROM knowledge_bases WHERE id = ?").get(id) as unknown as KnowledgeBaseRow | undefined;
  }

  async create(input: { name: string; slug?: string; description?: string }): Promise<KnowledgeBaseRow> {
    const slug = input.slug ?? slugFrom(input.name);
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) throw badRequest("could not make a slug from that name; give one");
    if (this.bySlug(slug)) throw badRequest(`a knowledge base with the slug '${slug}' already exists`);
    await this.repos.ensureRepo(slug);
    const row: KnowledgeBaseRow = { id: shortId(8), slug, name: input.name, description: input.description ?? "", created_at: now(), archived_at: null };
    this.db.conn.prepare("INSERT INTO knowledge_bases (id, slug, name, description, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(row.id, row.slug, row.name, row.description, row.created_at);
    return row;
  }

  update(slug: string, patch: { name?: string; description?: string }): KnowledgeBaseRow {
    const kb = this.require(slug);
    this.db.conn.prepare("UPDATE knowledge_bases SET name = ?, description = ? WHERE id = ?")
      .run(patch.name ?? kb.name, patch.description ?? kb.description, kb.id);
    return this.require(slug);
  }

  setArchived(slug: string, archived: boolean): KnowledgeBaseRow {
    const kb = this.require(slug);
    this.db.conn.prepare("UPDATE knowledge_bases SET archived_at = ? WHERE id = ?").run(archived ? now() : null, kb.id);
    return this.require(slug);
  }

  /** Delete an archived knowledge base for good, its repository included. The caller has checked the typed slug. */
  delete(slug: string): void {
    const kb = this.require(slug);
    if (!kb.archived_at) throw badRequest("archive the knowledge base first; only an archived one can be deleted");
    this.db.conn.prepare("DELETE FROM grants WHERE kb_id = ?").run(kb.id);
    this.db.conn.prepare("DELETE FROM knowledge_bases WHERE id = ?").run(kb.id);
    this.repos.deleteRepo(slug);
  }

  require(slug: string): KnowledgeBaseRow {
    const kb = this.bySlug(slug);
    if (!kb) throw new TransportError(102, `knowledge base '${slug}' not found`, 404);
    return kb;
  }

  grantsOf(kbId: string): GrantRow[] {
    return this.db.conn.prepare("SELECT g.user_id, u.name AS user, g.level FROM grants g JOIN users u ON u.id = g.user_id WHERE g.kb_id = ? ORDER BY u.name").all(kbId) as unknown as GrantRow[];
  }
  grantsFor(userId: string): { kb_id: string; level: GrantLevel }[] {
    return this.db.conn.prepare("SELECT kb_id, level FROM grants WHERE user_id = ?").all(userId) as unknown as { kb_id: string; level: GrantLevel }[];
  }
  grant(kbId: string, userId: string): GrantLevel | null {
    const r = this.db.conn.prepare("SELECT level FROM grants WHERE kb_id = ? AND user_id = ?").get(kbId, userId) as { level: GrantLevel } | undefined;
    return r?.level ?? null;
  }
  setGrant(kbId: string, userId: string, level: GrantLevel): void {
    this.db.conn.prepare("INSERT INTO grants (user_id, kb_id, level) VALUES (?, ?, ?) ON CONFLICT(user_id, kb_id) DO UPDATE SET level = excluded.level").run(userId, kbId, level);
  }
  removeGrant(kbId: string, userId: string): boolean {
    return this.db.conn.prepare("DELETE FROM grants WHERE kb_id = ? AND user_id = ?").run(kbId, userId).changes > 0;
  }
}
