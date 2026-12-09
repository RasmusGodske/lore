import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { ConfigService } from "../config";

export const TABLES = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  branch TEXT NOT NULL,
  container_id TEXT,
  workspace TEXT NOT NULL,
  base_commit TEXT,
  git_token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_id TEXT NOT NULL REFERENCES tokens(id),
  created_ip TEXT,
  purpose TEXT,
  read_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  closed_at TEXT,
  close_reason TEXT
);
CREATE TABLE IF NOT EXISTS identities (
  user_id TEXT NOT NULL REFERENCES users(id),
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  PRIMARY KEY (user_id, issuer)
);
CREATE TABLE IF NOT EXISTS gateways (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  issuer TEXT NOT NULL,
  audience TEXT NOT NULL,
  email_claim TEXT NOT NULL DEFAULT 'email',
  internal_address TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  client_id TEXT NOT NULL REFERENCES oauth_clients(id),
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES oauth_grants(id),
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES oauth_grants(id),
  kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS web_sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  method_id TEXT,
  ip TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_methods (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  issuer TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL,
  internal_address TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_success_at TEXT
);
CREATE TABLE IF NOT EXISTS activity_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT,
  email TEXT,
  method TEXT,
  ip TEXT,
  ok INTEGER NOT NULL DEFAULT 1,
  detail TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS knowledge_bases (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE TABLE IF NOT EXISTS grants (
  user_id TEXT NOT NULL REFERENCES users(id),
  kb_id TEXT NOT NULL REFERENCES knowledge_bases(id),
  level TEXT NOT NULL CHECK (level IN ('read','write')),
  PRIMARY KEY (user_id, kb_id)
);
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  ts TEXT NOT NULL,
  op TEXT NOT NULL,
  user_id TEXT,
  token_id TEXT,
  remote_ip TEXT,
  cmd TEXT,
  cwd TEXT,
  exit_code INTEGER,
  duration_ms INTEGER,
  stdin_bytes INTEGER,
  stdout_bytes INTEGER,
  stderr_bytes INTEGER,
  stdin_head TEXT,
  stdout_head TEXT,
  stderr_head TEXT,
  truncated INTEGER NOT NULL DEFAULT 0,
  extra TEXT
);
`;

export const INDEXES = `
CREATE INDEX IF NOT EXISTS sessions_state ON sessions(state);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS activity_ts ON activity_events(ts);
CREATE INDEX IF NOT EXISTS activity_kind ON activity_events(kind, ts);
CREATE INDEX IF NOT EXISTS oauth_grants_user ON oauth_grants(user_id);
CREATE INDEX IF NOT EXISTS oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX IF NOT EXISTS grants_kb ON grants(kb_id);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id, created_at);
CREATE INDEX IF NOT EXISTS audit_session ON audit_events(session_id, id);
CREATE INDEX IF NOT EXISTS audit_user ON audit_events(user_id, ts);
`;

/** One SQLite file holds users, tokens, sessions and audit events. */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private db?: DatabaseSync;
  constructor(private readonly config: ConfigService) {}

  onModuleInit() { this.open(); }
  onModuleDestroy() { this.db?.close(); this.db = undefined; }

  get conn(): DatabaseSync {
    if (!this.db) this.open();
    return this.db!;
  }

  private open() {
    fs.mkdirSync(path.dirname(this.config.dbPath), { recursive: true });
    this.adoptLegacyFile();
    this.db = new DatabaseSync(this.config.dbPath);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.db.exec(TABLES);
    this.migrate();
    this.db.exec(INDEXES);
  }

  /** The database was called kb.db before the tool was named lore; adopt an existing one once. */
  private adoptLegacyFile() {
    const dir = path.dirname(this.config.dbPath);
    const legacy = path.join(dir, "kb.db");
    if (fs.existsSync(this.config.dbPath) || !fs.existsSync(legacy)) return;
    for (const suffix of ["", "-wal", "-shm"]) {
      if (fs.existsSync(legacy + suffix)) fs.renameSync(legacy + suffix, this.config.dbPath + suffix);
    }
  }

  /** Additive migrations: columns that later versions added to existing tables. */
  private migrate() {
    const db = this.db!;
    const columns = (table: string) => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
    for (const [table, defs] of Object.entries(MIGRATION_COLUMNS)) {
      const have = columns(table);
      for (const [name, ddl] of Object.entries(defs)) {
        if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
      }
    }
  }
}

/** Column -> DDL, per table. Add here when a column is added to SCHEMA after first release. Runs before indexes. */
export const MIGRATION_COLUMNS: Record<string, Record<string, string>> = {
  users: { email: "TEXT", disabled_at: "TEXT", kind: "TEXT NOT NULL DEFAULT 'person'" },
  gateways: { trust_unverified_email: "INTEGER NOT NULL DEFAULT 0" },
  auth_methods: { trust_unverified_email: "INTEGER NOT NULL DEFAULT 0" },
  sessions: {
    created_ip: "TEXT", read_only: "INTEGER NOT NULL DEFAULT 0",
    kb_id: "TEXT", changes: "TEXT NOT NULL DEFAULT 'open'", commit_sha: "TEXT",
    unmerged_branch: "TEXT", source_branch: "TEXT", main_at_open: "TEXT",
  },
  audit_events: {
    user_id: "TEXT", token_id: "TEXT", remote_ip: "TEXT",
    stdin_bytes: "INTEGER", stdin_head: "TEXT", truncated: "INTEGER NOT NULL DEFAULT 0",
  },
};

export const now = () => new Date().toISOString();
