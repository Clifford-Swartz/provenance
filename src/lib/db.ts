import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { SEED_ENTITIES } from "./seed";

/**
 * Bump when the way Blockscout tags are interpreted changes; previously
 * discovered labels and entities are then dropped and fetched again.
 */
const LABEL_LOGIC_VERSION = "2";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entities (
  slug        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'other',
  website     TEXT,
  twitter     TEXT,
  description TEXT,
  source      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- Lower-case alternative names, used to match Blockscout labels to entities.
CREATE TABLE IF NOT EXISTS entity_aliases (
  alias TEXT PRIMARY KEY,
  slug  TEXT NOT NULL REFERENCES entities(slug) ON DELETE CASCADE
);

-- chain_id 0 means the label applies on every chain.
CREATE TABLE IF NOT EXISTS address_labels (
  address     TEXT NOT NULL,
  chain_id    INTEGER NOT NULL DEFAULT 0,
  label       TEXT,
  entity_slug TEXT REFERENCES entities(slug) ON DELETE SET NULL,
  tags        TEXT NOT NULL DEFAULT '[]',
  source      TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (address, chain_id)
);
CREATE INDEX IF NOT EXISTS idx_labels_entity ON address_labels(entity_slug);
CREATE INDEX IF NOT EXISTS idx_labels_label ON address_labels(label);

CREATE TABLE IF NOT EXISTS alert_rules (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  target_type     TEXT NOT NULL,
  target          TEXT NOT NULL,
  chains          TEXT,
  direction       TEXT NOT NULL DEFAULT 'any',
  min_usd         REAL NOT NULL DEFAULT 0,
  token           TEXT,
  webhook_url     TEXT,
  enabled         INTEGER NOT NULL DEFAULT 1,
  created_at      INTEGER NOT NULL,
  last_checked_at INTEGER,
  last_error      TEXT
);

-- Newest transfer timestamp already processed, per rule and chain.
CREATE TABLE IF NOT EXISTS alert_cursors (
  rule_id INTEGER NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  chain   TEXT NOT NULL,
  last_ts INTEGER NOT NULL,
  PRIMARY KEY (rule_id, chain)
);

CREATE TABLE IF NOT EXISTS alert_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id     INTEGER NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  transfer_id TEXT NOT NULL,
  ts          INTEGER NOT NULL,
  usd         REAL,
  payload     TEXT NOT NULL,
  read        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  UNIQUE (rule_id, transfer_id)
);
CREATE INDEX IF NOT EXISTS idx_events_created ON alert_events(created_at DESC);

-- AI analyst conversations; subject is an address or entity slug (NULL for Ask).
CREATE TABLE IF NOT EXISTS ai_chats (
  id           TEXT PRIMARY KEY,
  subject_type TEXT,
  subject      TEXT,
  title        TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_chats_subject ON ai_chats(subject_type, subject, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  id         TEXT PRIMARY KEY,
  chat_id    TEXT NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  steps      TEXT NOT NULL DEFAULT '[]',
  status     TEXT NOT NULL DEFAULT 'done',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_chat ON ai_messages(chat_id, created_at);
`;

function seed(db: Database.Database) {
  const now = Date.now();
  const upsertEntity = db.prepare(`
    INSERT INTO entities (slug, name, type, website, twitter, description, source, created_at, updated_at)
    VALUES (@slug, @name, @type, @website, @twitter, @description, 'seed', @now, @now)
    ON CONFLICT(slug) DO UPDATE SET
      name = excluded.name, type = excluded.type, website = excluded.website,
      twitter = excluded.twitter, description = excluded.description,
      source = 'seed', updated_at = excluded.updated_at
    WHERE entities.source != 'user'
  `);
  const upsertAlias = db.prepare(
    `INSERT OR IGNORE INTO entity_aliases (alias, slug) VALUES (?, ?)`,
  );
  const upsertLabel = db.prepare(`
    INSERT INTO address_labels (address, chain_id, label, entity_slug, tags, source, updated_at)
    VALUES (?, 0, ?, ?, '[]', 'seed', ?)
    ON CONFLICT(address, chain_id) DO UPDATE SET
      label = excluded.label, entity_slug = excluded.entity_slug, updated_at = excluded.updated_at
    WHERE address_labels.source != 'user'
  `);

  db.transaction(() => {
    for (const e of SEED_ENTITIES) {
      upsertEntity.run({
        slug: e.slug,
        name: e.name,
        type: e.type,
        website: e.website ?? null,
        twitter: e.twitter ?? null,
        description: e.description ?? null,
        now,
      });
      for (const alias of [e.name.toLowerCase(), ...(e.aliases ?? [])]) {
        upsertAlias.run(alias, e.slug);
      }
      for (const [address, label] of e.addresses) {
        upsertLabel.run(address.toLowerCase(), label, e.slug, now);
      }
    }
  })();
}

function refreshDiscoveredLabels(db: Database.Database) {
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'label_logic'`).get() as
    | { value: string }
    | undefined;
  if (row?.value === LABEL_LOGIC_VERSION) return;
  db.transaction(() => {
    db.prepare(`DELETE FROM address_labels WHERE source = 'blockscout'`).run();
    // Keep discovered entities that the user has built on.
    db.prepare(
      `DELETE FROM entities WHERE source = 'blockscout'
         AND slug NOT IN (SELECT entity_slug FROM address_labels WHERE entity_slug IS NOT NULL)
         AND slug NOT IN (SELECT target FROM alert_rules WHERE target_type = 'entity')`,
    ).run();
    db.prepare(
      `INSERT INTO meta (key, value) VALUES ('label_logic', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(LABEL_LOGIC_VERSION);
  })();
}

function open() {
  // The DB lives outside the build output; tell the bundler not to trace it.
  const file = path.resolve(
    /* turbopackIgnore: true */ process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "provenance.db"),
  );
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(SCHEMA);
  refreshDiscoveredLabels(db);
  seed(db);
  return db;
}

const g = globalThis as unknown as { __db?: Database.Database };

export function getDb() {
  return (g.__db ??= open());
}
