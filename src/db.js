import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS profiles (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  class      TEXT NOT NULL,
  spec       TEXT,
  level      INTEGER,
  ap         INTEGER NOT NULL,
  dp         INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS events (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  channel_id       TEXT NOT NULL,
  message_id       TEXT,
  creator_id       TEXT NOT NULL,
  type             TEXT NOT NULL,
  title            TEXT NOT NULL,
  location         TEXT,
  description      TEXT,
  start_at         INTEGER NOT NULL,
  capacity         INTEGER NOT NULL,
  min_ap           INTEGER NOT NULL DEFAULT 0,
  min_dp           INTEGER NOT NULL DEFAULT 0,
  recurring        TEXT NOT NULL DEFAULT 'none',
  reminder_minutes INTEGER NOT NULL DEFAULT 30,
  reminder_sent    INTEGER NOT NULL DEFAULT 0,
  next_created     INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'open',
  created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_guild_start ON events (guild_id, start_at);

CREATE TABLE IF NOT EXISTS signups (
  event_id  INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL,
  status    TEXT NOT NULL CHECK (status IN ('main', 'waitlist', 'tentative')),
  class     TEXT NOT NULL,
  spec      TEXT,
  level     INTEGER,
  ap        INTEGER NOT NULL,
  dp        INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS templates (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  config     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);
`;

function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const conn = new DatabaseSync(path);
  conn.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') conn.exec('PRAGMA journal_mode = WAL;');
  conn.exec(SCHEMA);
  const have = conn.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
  for (const [col, def] of [['duration', 'INTEGER NOT NULL DEFAULT 120'], ['image_url', 'TEXT'], ['role_id', 'TEXT']]) {
    if (!have.includes(col)) conn.exec(`ALTER TABLE events ADD COLUMN ${col} ${def}`);
  }
  for (const t of ['profiles', 'signups']) conn.exec(`UPDATE ${t} SET spec = 'None' WHERE spec = 'Tidak ada'`);
  return conn;
}

export const db = openDb(process.env.DB_PATH || 'data/lfp.db');

// ---------- profiles ----------

export function getProfile(guildId, userId) {
  return db.prepare('SELECT * FROM profiles WHERE guild_id = ? AND user_id = ?').get(guildId, userId) ?? null;
}

export function setProfile(p) {
  db.prepare(`
    INSERT INTO profiles (guild_id, user_id, class, spec, level, ap, dp, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET
      class = excluded.class, spec = excluded.spec, level = excluded.level,
      ap = excluded.ap, dp = excluded.dp, updated_at = excluded.updated_at
  `).run(p.guild_id, p.user_id, p.class ?? '', p.spec ?? null, p.level ?? null, p.ap, p.dp, p.updated_at ?? Date.now()); // ponytail: class/spec unused, columns kept to avoid a migration
}

// ---------- events ----------

export function insertEvent(e) {
  const info = db.prepare(`
    INSERT INTO events (guild_id, channel_id, message_id, creator_id, type, title, location, description,
      start_at, capacity, min_ap, min_dp, recurring, reminder_sent, next_created, status, created_at, duration, image_url, role_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    e.guild_id, e.channel_id, e.message_id ?? null, e.creator_id, e.type, e.title, e.location ?? null,
    e.description ?? null, e.start_at, e.capacity, e.min_ap ?? 0, e.min_dp ?? 0, e.recurring ?? 'none',
    e.reminder_sent ?? 0, e.next_created ?? 0, e.status ?? 'open', e.created_at ?? Date.now(),
    e.duration ?? 120, e.image_url ?? null, e.role_id ?? null,
  );
  return Number(info.lastInsertRowid);
}

export function getEvent(id) {
  return db.prepare('SELECT * FROM events WHERE id = ?').get(id) ?? null;
}

export function deleteEvent(id) {
  db.prepare('DELETE FROM events WHERE id = ?').run(id);
}

const EVENT_COLUMNS = new Set([
  'channel_id', 'message_id', 'creator_id', 'title', 'location', 'description', 'start_at', 'capacity',
  'min_ap', 'min_dp', 'duration', 'image_url', 'role_id', 'recurring', 'reminder_sent', 'next_created', 'status',
]);

export function updateEventFields(id, fields) {
  const keys = Object.keys(fields).filter((k) => EVENT_COLUMNS.has(k));
  if (!keys.length) return;
  const sql = `UPDATE events SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
  db.prepare(sql).run(...keys.map((k) => fields[k] ?? null), id);
}

export function listUpcomingEvents(guildId, now) {
  return db.prepare("SELECT * FROM events WHERE guild_id = ? AND status = 'open' AND start_at > ? ORDER BY start_at ASC")
    .all(guildId, now);
}

export function dueReminders(now, maxMinutes) {
  return db.prepare("SELECT * FROM events WHERE status = 'open' AND start_at > ? AND start_at <= ? ORDER BY start_at ASC")
    .all(now, now + maxMinutes * 60000);
}

// 'skipped' = one occurrence cancelled, series goes on. 'cancelled' = series stopped.
export function dueRecurring(now) {
  return db.prepare(`
    SELECT * FROM events
    WHERE status IN ('open', 'skipped') AND recurring IN ('daily', 'weekly') AND next_created = 0 AND start_at <= ?
    ORDER BY start_at ASC
  `).all(now);
}

// ---------- signups ----------

export function getSignups(eventId) {
  return db.prepare('SELECT * FROM signups WHERE event_id = ? ORDER BY joined_at ASC, user_id ASC').all(eventId);
}

export function getSignup(eventId, userId) {
  return db.prepare('SELECT * FROM signups WHERE event_id = ? AND user_id = ?').get(eventId, userId) ?? null;
}

export function upsertSignup(s) {
  db.prepare(`
    INSERT INTO signups (event_id, user_id, status, class, spec, level, ap, dp, joined_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_id, user_id) DO UPDATE SET
      status = excluded.status, class = excluded.class, spec = excluded.spec, level = excluded.level,
      ap = excluded.ap, dp = excluded.dp, joined_at = excluded.joined_at
  `).run(s.event_id, s.user_id, s.status, s.class ?? '', s.spec ?? null, s.level ?? null, s.ap, s.dp, s.joined_at ?? Date.now());
}

export function setSignupStatus(eventId, userId, status, joinedAt = null) {
  if (joinedAt === null) {
    db.prepare('UPDATE signups SET status = ? WHERE event_id = ? AND user_id = ?').run(status, eventId, userId);
  } else {
    db.prepare('UPDATE signups SET status = ?, joined_at = ? WHERE event_id = ? AND user_id = ?').run(status, joinedAt, eventId, userId);
  }
}

export function deleteSignupRow(eventId, userId) {
  db.prepare('DELETE FROM signups WHERE event_id = ? AND user_id = ?').run(eventId, userId);
}

// ---------- templates ----------

export function saveTemplate({ guild_id, name, creator_id, config }) {
  db.prepare(`
    INSERT INTO templates (guild_id, name, creator_id, config, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, name) DO UPDATE SET
      creator_id = excluded.creator_id, config = excluded.config, created_at = excluded.created_at
  `).run(guild_id, name, creator_id, JSON.stringify(config), Date.now());
}

export function getTemplate(guildId, name) {
  const row = db.prepare('SELECT * FROM templates WHERE guild_id = ? AND name = ?').get(guildId, name);
  return row ? { ...row, config: JSON.parse(row.config) } : null;
}

export function listTemplates(guildId) {
  return db.prepare('SELECT * FROM templates WHERE guild_id = ? ORDER BY name ASC').all(guildId)
    .map((row) => ({ ...row, config: JSON.parse(row.config) }));
}

export function deleteTemplate(guildId, name) {
  return db.prepare('DELETE FROM templates WHERE guild_id = ? AND name = ?').run(guildId, name).changes > 0;
}
