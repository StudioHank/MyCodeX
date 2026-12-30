import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import Migration0122 from "../persistence/Migrations/122_BotStorage.ts";
import Migration0123 from "../persistence/Migrations/123_BotGroups.ts";

export const botTestSqlLayer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const filename = path.join(config.baseDir, "bot-test.sqlite");
    const initLayer = Layer.effectDiscard(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA foreign_keys = ON`;
        const rows = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'bots'
        `;
        if (rows.length === 0) {
          yield* Migration0122;
        }
        const groupRows = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'bot_groups'
        `;
        if (groupRows.length === 0) {
          yield* Migration0123;
        }
      }),
    ).pipe(Layer.orDie);
    return initLayer.pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename })));
  }),
);
