import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    record_json TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX bots_created_at_idx ON bots(created_at)`;

  yield* sql`CREATE TABLE bot_sessions (
    id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    meta_json TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX bot_sessions_bot_updated_idx ON bot_sessions(bot_id, updated_at DESC)`;
  yield* sql`CREATE INDEX bot_sessions_bot_archived_idx ON bot_sessions(bot_id, archived_at)`;

  yield* sql`CREATE TABLE bot_session_messages (
    id TEXT NOT NULL,
    bot_id TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES bot_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    status TEXT,
    created_at TEXT NOT NULL,
    message_json TEXT NOT NULL,
    PRIMARY KEY (session_id, id)
  )`;
  yield* sql`CREATE INDEX bot_session_messages_session_seq_idx ON bot_session_messages(session_id, seq)`;
  yield* sql`CREATE INDEX bot_session_messages_bot_idx ON bot_session_messages(bot_id)`;

  yield* sql`CREATE TABLE bot_dispatches (
    id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    collaboration_key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    status TEXT NOT NULL,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    card_json TEXT NOT NULL,
    context_pack_json TEXT
  )`;
  yield* sql`CREATE INDEX bot_dispatches_seq_idx ON bot_dispatches(seq)`;
  yield* sql`CREATE INDEX bot_dispatches_bot_collab_idx ON bot_dispatches(bot_id, collaboration_key, seq)`;
  yield* sql`CREATE INDEX bot_dispatches_bot_archived_idx ON bot_dispatches(bot_id, archived_at)`;
  yield* sql`CREATE INDEX bot_dispatches_status_idx ON bot_dispatches(status)`;

  yield* sql`CREATE TABLE bot_queue (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    bot_id TEXT NOT NULL,
    held INTEGER NOT NULL DEFAULT 0,
    held_reason TEXT,
    entry_json TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX bot_queue_bot_idx ON bot_queue(bot_id, seq)`;

  yield* sql`CREATE TABLE bot_storage_imports (
    source_key TEXT PRIMARY KEY,
    source_path TEXT NOT NULL,
    backup_path TEXT,
    item_count INTEGER NOT NULL,
    imported_at TEXT NOT NULL
  )`;
});
