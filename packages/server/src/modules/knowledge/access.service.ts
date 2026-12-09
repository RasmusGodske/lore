import { Injectable } from "@nestjs/common";
import type { UserRow } from "../auth";
import { forbidden, TransportError } from "../api";
import { KnowledgeBasesService, KnowledgeBaseRow, GrantLevel } from "./knowledge-bases.service";

const rank = { read: 1, write: 2 } as const;

/**
 * The one place that decides who may touch which knowledge base. Everything else asks here, on
 * every call, so disabling a person or removing a grant takes effect at once for every app that
 * acts as them. Being an administrator manages knowledge bases; it grants no access to their
 * content (an administrator who needs to read one gives themselves a grant).
 */
@Injectable()
export class AccessService {
  constructor(private readonly kbs: KnowledgeBasesService) {}

  levelFor(user: UserRow, kb: KnowledgeBaseRow): GrantLevel | null {
    if (user.disabled_at) return null;
    return this.kbs.grant(kb.id, user.id);
  }

  /** The knowledge base, if the person may do at least `needed` on it; otherwise "not found" for a stranger, 403 for a reader who needs more. */
  require(user: UserRow, slug: string, needed: GrantLevel): KnowledgeBaseRow & { level: GrantLevel } {
    const kb = this.kbs.require(slug);
    const level = this.levelFor(user, kb);
    if (!level) throw new TransportError(102, `knowledge base '${slug}' not found`, 404); // as for a name that does not exist
    if (rank[level!] < rank[needed]) throw forbidden(`you have ${level} access to '${slug}'; this needs ${needed}`);
    return { ...kb, level: level! };
  }

  /** What a person can reach: their grants (archived ones excluded), or for an administrator also every other knowledge base, with a null grant. */
  reachable(user: UserRow): (KnowledgeBaseRow & { grant: GrantLevel | null })[] {
    return this.kbs.list()
      .map((kb) => ({ ...kb, grant: this.levelFor(user, kb) }))
      .filter((kb) => kb.grant !== null || !!user.is_admin);
  }
}
