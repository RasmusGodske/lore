import { Injectable } from "@nestjs/common";
import { DatabaseService, now } from "../database";
import { shortId } from "./ids";
import { badRequest } from "../api";

export interface UserRow {
  id: string; name: string; is_admin: number; created_at: string;
  /** The person's address; the name of a v1 user that was not one stays without. */
  email: string | null;
  disabled_at: string | null;
  kind: "person" | "machine";
}

@Injectable()
export class UsersService {
  constructor(private readonly db: DatabaseService) {}

  /** Lowercase letters, digits, '.', '_', '-', '@' and '+', so an e-mail address is a valid name. */
  static validName(name: string): boolean { return /^[a-z0-9][a-z0-9._@+-]{0,127}$/.test(name); }

  /** A person: identified by their email address, which is also their name. */
  createPerson(email: string, isAdmin: boolean): UserRow {
    const e = email.trim().toLowerCase();
    if (!UsersService.validEmail(e)) throw badRequest("that does not look like an email address");
    if (this.byEmail(e)) throw badRequest(`${e} is already on the list`);
    return this.insert({ name: e, email: e, admin: isAdmin, kind: "person" });
  }

  /** A machine account: no sign-in, no email; it acts through tokens an administrator mints. */
  createMachine(name: string): UserRow {
    if (!UsersService.validName(name) || name.includes("@")) throw badRequest("a machine account's name is lowercase letters, digits, '.', '_', '-' or '+'");
    if (this.byName(name)) throw badRequest(`'${name}' already exists`);
    return this.insert({ name, email: null, admin: false, kind: "machine" });
  }

  /** Break-glass and tests: a user by name. An email-shaped name is a person, anything else a person without an email (as migrated from v1). */
  create(name: string, isAdmin: boolean): UserRow {
    if (!UsersService.validName(name)) throw badRequest("user name must be lowercase letters, digits, '.', '_', '-', '@' or '+'");
    if (this.byName(name)) throw badRequest(`user '${name}' already exists`);
    return this.insert({ name, email: UsersService.validEmail(name) ? name : null, admin: isAdmin, kind: "person" });
  }

  static validEmail(e: string): boolean { return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) && e.length <= 128; }

  private insert(u: { name: string; email: string | null; admin: boolean; kind: "person" | "machine" }): UserRow {
    const row: UserRow = { id: shortId(8), name: u.name, is_admin: u.admin ? 1 : 0, created_at: now(), email: u.email, disabled_at: null, kind: u.kind };
    this.db.conn.prepare("INSERT INTO users (id, name, is_admin, created_at, email, kind) VALUES (?, ?, ?, ?, ?, ?)")
      .run(row.id, row.name, row.is_admin, row.created_at, row.email, row.kind);
    return row;
  }

  update(id: string, patch: { admin?: boolean; disabled?: boolean; email?: string }): UserRow {
    const u = this.byId(id);
    if (!u) throw badRequest(`no user '${id}'`);
    if (patch.email !== undefined) {
      const e = patch.email.trim().toLowerCase();
      if (u.kind !== "person") throw badRequest("a machine account has no email");
      if (!UsersService.validEmail(e)) throw badRequest("that does not look like an email address");
      const other = this.byEmail(e);
      if (other && other.id !== id) throw badRequest(`${e} is already on the list`);
      this.db.conn.prepare("UPDATE users SET email = ? WHERE id = ?").run(e, id);
    }
    if (patch.admin !== undefined) this.setAdmin(id, patch.admin);
    if (patch.disabled !== undefined) this.db.conn.prepare("UPDATE users SET disabled_at = ? WHERE id = ?").run(patch.disabled ? now() : null, id);
    return this.byId(id)!;
  }

  adminCount(): number {
    return (this.db.conn.prepare("SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND disabled_at IS NULL").get() as { n: number }).n;
  }

  byEmail(email: string): UserRow | undefined {
    return this.db.conn.prepare("SELECT * FROM users WHERE lower(email) = lower(?)").get(email) as unknown as UserRow | undefined;
  }

  setAdmin(id: string, isAdmin: boolean): boolean {
    return this.db.conn.prepare("UPDATE users SET is_admin = ? WHERE id = ?").run(isAdmin ? 1 : 0, id).changes > 0;
  }

  list(): UserRow[] {
    return this.db.conn.prepare("SELECT * FROM users ORDER BY created_at").all() as unknown as UserRow[];
  }
  byId(id: string): UserRow | undefined {
    return this.db.conn.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow | undefined;
  }
  byName(name: string): UserRow | undefined {
    return this.db.conn.prepare("SELECT * FROM users WHERE name = ?").get(name) as unknown as UserRow | undefined;
  }

  /**
   * The address is the identity, and an address can change hands at a provider. The first sign-in of a person with a provider
   * remembers the provider's own id for them (`sub`); a later sign-in by the same address with another id is refused.
   */
  bindIdentity(userId: string, issuer: string, subject: string): boolean {
    const row = this.db.conn.prepare("SELECT subject FROM identities WHERE user_id = ? AND issuer = ?").get(userId, issuer) as { subject: string } | undefined;
    if (!row) { this.db.conn.prepare("INSERT INTO identities (user_id, issuer, subject, first_seen) VALUES (?, ?, ?, ?)").run(userId, issuer, subject, now()); return true; }
    return row.subject === subject;
  }

  /** An administrator who knowingly moves a person to another account at the provider clears what was remembered. */
  forgetIdentities(userId: string): void { this.db.conn.prepare("DELETE FROM identities WHERE user_id = ?").run(userId); }

}
