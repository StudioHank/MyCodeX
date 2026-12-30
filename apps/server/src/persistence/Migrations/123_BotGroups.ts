import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bot_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX bot_groups_sort_order_idx ON bot_groups(sort_order, created_at)`;

  yield* sql`CREATE TABLE bot_group_members (
    group_id TEXT NOT NULL REFERENCES bot_groups(id) ON DELETE CASCADE,
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL,
    PRIMARY KEY (bot_id)
  )`;
  yield* sql`CREATE INDEX bot_group_members_group_idx ON bot_group_members(group_id, sort_order)`;
});
