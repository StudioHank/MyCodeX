import {
  botCollaborationKey,
  BotContextPack,
  BotDispatchRequest,
  BotError,
  type BotGroup,
  type BotGroupsApplyResult,
  type BotGroupsChange,
  type BotGroupsSnapshot,
  BotId,
  BotQueueHeldReason,
  BotSessionId,
  BotChatMessage,
  type BotSession,
  type IsoDateTime,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { StoredBotRecord } from "./BotEvolution.ts";

export interface StoredDispatchEntry {
  readonly card: BotDispatchRequest;
  readonly contextPack?: BotContextPack;
}

export const PersistedBotQueueEntry = Schema.Union([
  Schema.Struct({
    id: Schema.String,
    kind: Schema.Literal("direct"),
    botId: BotId,
    sessionId: BotSessionId,
    queuedMessageId: Schema.String,
    held: Schema.optional(Schema.Boolean),
    heldReason: Schema.optional(BotQueueHeldReason),
    createdAt: Schema.String,
  }),
  Schema.Struct({
    id: Schema.String,
    kind: Schema.Literal("dispatch"),
    botId: BotId,
    dispatchId: Schema.String,
    held: Schema.optional(Schema.Boolean),
    heldReason: Schema.optional(BotQueueHeldReason),
    createdAt: Schema.String,
  }),
]);
export type PersistedBotQueueEntry = typeof PersistedBotQueueEntry.Type;

const LegacyStoredDispatchEntry = Schema.Struct({
  card: BotDispatchRequest,
  contextPack: Schema.optional(BotContextPack),
});

const decodeLegacyBot = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredBotRecord));
const decodeLegacyDispatches = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Union([Schema.Array(LegacyStoredDispatchEntry), Schema.Array(BotDispatchRequest)]),
  ),
);
const decodeLegacyQueue = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(PersistedBotQueueEntry)),
);
// Turn items contain DateTime.Utc values. Restore them before RPC encodes the snapshot.
const messageJsonSchema = Schema.fromJsonString(BotChatMessage);
const cardJsonSchema = Schema.fromJsonString(BotDispatchRequest);
const encodeMessage = Schema.encodeEffect(messageJsonSchema);
const decodeMessage = Schema.decodeUnknownEffect(messageJsonSchema);
const encodeCard = Schema.encodeEffect(cardJsonSchema);
const decodeCard = Schema.decodeUnknownEffect(cardJsonSchema);
const encodeJsonString = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeJsonString = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const isBotError = Schema.is(BotError);
const toBotError = (cause: unknown) =>
  isBotError(cause) ? cause : new BotError({ message: String(cause) });

function splitBotRecord(bot: StoredBotRecord) {
  const { sessions: _sessions, messages: _messages, ...record } = bot;
  return record;
}

function splitSessionMeta(session: BotSession) {
  const {
    messages: _messages,
    archivedAt: _archivedAt,
    title: _title,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...meta
  } = session;
  return meta;
}

function splitDispatchCard(card: BotDispatchRequest) {
  const { archivedAt: _archivedAt, ...rest } = card;
  return rest;
}

function shallowEqualBotMeta(a: StoredBotRecord, b: StoredBotRecord): boolean {
  const recA = splitBotRecord(a) as Record<string, unknown>;
  const recB = splitBotRecord(b) as Record<string, unknown>;
  const keysA = Object.keys(recA).filter((k) => k !== "updatedAt");
  const keysB = Object.keys(recB).filter((k) => k !== "updatedAt");
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (recA[key] !== recB[key]) return false;
  }
  return true;
}

function shallowEqualSessionMeta(a: BotSession, b: BotSession): boolean {
  return (
    a.title === b.title &&
    a.archivedAt === b.archivedAt &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    a.queuedMessages === b.queuedMessages &&
    a.compactedSummary === b.compactedSummary &&
    a.lastReflectedMessageId === b.lastReflectedMessageId &&
    a.lastReflectedAt === b.lastReflectedAt &&
    a.lastFinishedReplyId === b.lastFinishedReplyId &&
    a.compactedUpToMessageId === b.compactedUpToMessageId &&
    a.providerState === b.providerState
  );
}

interface BotRow {
  readonly id: string;
  readonly name: string;
  readonly paused: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly record_json: string;
}

interface BotSessionRow {
  readonly id: string;
  readonly bot_id: string;
  readonly title: string;
  readonly archived_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly sort_order: number;
  readonly meta_json: string;
}

interface BotSessionMessageRow {
  readonly id: string;
  readonly bot_id: string;
  readonly session_id: string;
  readonly seq: number;
  readonly message_json: string;
}

interface BotDispatchRow {
  readonly id: string;
  readonly bot_id: string;
  readonly collaboration_key: string;
  readonly seq: number;
  readonly status: string;
  readonly archived_at: string | null;
  readonly created_at: string;
  readonly updated_at: string | null;
  readonly card_json: string;
  readonly context_pack_json: string | null;
}

interface BotQueueRow {
  readonly seq: number;
  readonly entry_json: string;
}

export interface BotStore {
  readonly loadAll: () => Effect.Effect<
    {
      readonly bots: StoredBotRecord[];
      readonly dispatches: StoredDispatchEntry[];
      readonly queue: PersistedBotQueueEntry[];
    },
    BotError
  >;
  readonly saveBotDiff: (
    prev: StoredBotRecord | undefined,
    next: StoredBotRecord,
  ) => Effect.Effect<void, BotError>;
  readonly deleteBot: (botId: BotId) => Effect.Effect<void, BotError>;
  readonly setSessionsArchivedBatch: (input: {
    readonly botId: BotId;
    readonly sessionIds: ReadonlyArray<BotSessionId>;
    readonly archivedAt: IsoDateTime | null;
    readonly updatedAt: IsoDateTime;
  }) => Effect.Effect<void, BotError>;
  readonly upsertDispatch: (entry: StoredDispatchEntry) => Effect.Effect<void, BotError>;
  readonly upsertDispatchesBatch: (
    entries: ReadonlyArray<StoredDispatchEntry>,
  ) => Effect.Effect<void, BotError>;
  readonly setDispatchArchived: (
    botId: BotId,
    dispatchId: string,
    archivedAt: IsoDateTime | null,
  ) => Effect.Effect<void, BotError>;
  readonly setDispatchesArchivedBatch: (
    botId: BotId,
    dispatchIds: ReadonlyArray<string>,
    archivedAt: IsoDateTime | null,
  ) => Effect.Effect<void, BotError>;
  readonly replaceQueue: (
    entries: ReadonlyArray<PersistedBotQueueEntry>,
  ) => Effect.Effect<void, BotError>;
  readonly loadGroups: () => Effect.Effect<BotGroupsSnapshot, BotError>;
  readonly changeGroups: (
    change: BotGroupsChange,
    options: { readonly newGroupId: () => Effect.Effect<string>; readonly nowIso: IsoDateTime },
  ) => Effect.Effect<BotGroupsApplyResult, BotError>;
}

export function makeBotStore(input: {
  readonly sql: SqlClient.SqlClient;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly botsRootDir: string;
}): BotStore {
  const { sql, fs, path, botsRootDir } = input;
  const backupRootDir = path.join(botsRootDir, ".legacy-backup");
  const dispatchSeqById = new Map<string, number>();
  let nextDispatchSeq = 0;

  const ensureBackup = Effect.fn("BotStore.ensureBackup")(function* (
    sourcePath: string,
    relativeBackupPath: string,
  ) {
    const backupPath = path.join(backupRootDir, relativeBackupPath);
    const alreadyBackedUp = yield* fs.exists(backupPath);
    if (!alreadyBackedUp) {
      yield* fs.makeDirectory(path.dirname(backupPath), { recursive: true });
      yield* fs.copyFile(sourcePath, backupPath);
    }
    return backupPath;
  }, Effect.mapError(toBotError));

  const hasImported = Effect.fn("BotStore.hasImported")(function* (sourceKey: string) {
    const rows = yield* sql<{ readonly source_key: string }>`
      SELECT source_key FROM bot_storage_imports WHERE source_key = ${sourceKey}
    `;
    return rows.length > 0;
  }, Effect.mapError(toBotError));

  const insertBotUnlocked = Effect.fnUntraced(function* (bot: StoredBotRecord) {
    const recordJson = yield* encodeJsonString(splitBotRecord(bot));
    yield* sql`
      INSERT INTO bots (id, name, paused, created_at, updated_at, record_json)
      VALUES (${bot.id}, ${bot.name}, ${bot.paused ? 1 : 0}, ${bot.createdAt}, ${bot.updatedAt}, ${recordJson})
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        paused = excluded.paused,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        record_json = excluded.record_json
    `;
  });

  const insertSessionMetaUnlocked = Effect.fnUntraced(function* (
    botId: BotId,
    session: BotSession,
    sortOrder: number,
  ) {
    const metaJson = yield* encodeJsonString(splitSessionMeta(session));
    yield* sql`
      INSERT INTO bot_sessions (id, bot_id, title, archived_at, created_at, updated_at, sort_order, meta_json)
      VALUES (
        ${session.id},
        ${botId},
        ${session.title},
        ${session.archivedAt ?? null},
        ${session.createdAt},
        ${session.updatedAt},
        ${sortOrder},
        ${metaJson}
      )
      ON CONFLICT(id) DO UPDATE SET
        bot_id = excluded.bot_id,
        title = excluded.title,
        archived_at = excluded.archived_at,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        sort_order = excluded.sort_order,
        meta_json = excluded.meta_json
    `;
  });

  const insertMessageUnlocked = Effect.fnUntraced(function* (
    botId: BotId,
    sessionId: BotSessionId,
    seq: number,
    message: BotChatMessage,
  ) {
    const messageJson = yield* encodeMessage(message);
    yield* sql`
      INSERT INTO bot_session_messages (id, bot_id, session_id, seq, role, status, created_at, message_json)
      VALUES (
        ${message.id},
        ${botId},
        ${sessionId},
        ${seq},
        ${message.role},
        ${message.status ?? null},
        ${message.createdAt},
        ${messageJson}
      )
      ON CONFLICT(session_id, id) DO UPDATE SET
        bot_id = excluded.bot_id,
        seq = excluded.seq,
        role = excluded.role,
        status = excluded.status,
        created_at = excluded.created_at,
        message_json = excluded.message_json
    `;
  });

  const insertDispatchUnlocked = Effect.fnUntraced(function* (
    entry: StoredDispatchEntry,
    seq: number,
  ) {
    const card = entry.card;
    const cardJson = yield* encodeCard(splitDispatchCard(card));
    const hasContextPack = entry.contextPack !== undefined;
    const contextPackJson = hasContextPack ? yield* encodeJsonString(entry.contextPack) : null;
    const collabKey = botCollaborationKey(card.source);
    if (hasContextPack) {
      yield* sql`
        INSERT INTO bot_dispatches (
          id, bot_id, collaboration_key, seq, status, archived_at, created_at, updated_at, card_json, context_pack_json
        )
        VALUES (
          ${card.id},
          ${card.botId},
          ${collabKey},
          ${seq},
          ${card.status},
          ${card.archivedAt ?? null},
          ${card.createdAt},
          ${card.updatedAt ?? null},
          ${cardJson},
          ${contextPackJson}
        )
        ON CONFLICT(id) DO UPDATE SET
          bot_id = excluded.bot_id,
          collaboration_key = excluded.collaboration_key,
          status = excluded.status,
          archived_at = excluded.archived_at,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          card_json = excluded.card_json,
          context_pack_json = excluded.context_pack_json
      `;
    } else {
      yield* sql`
        INSERT INTO bot_dispatches (
          id, bot_id, collaboration_key, seq, status, archived_at, created_at, updated_at, card_json, context_pack_json
        )
        VALUES (
          ${card.id},
          ${card.botId},
          ${collabKey},
          ${seq},
          ${card.status},
          ${card.archivedAt ?? null},
          ${card.createdAt},
          ${card.updatedAt ?? null},
          ${cardJson},
          NULL
        )
        ON CONFLICT(id) DO UPDATE SET
          bot_id = excluded.bot_id,
          collaboration_key = excluded.collaboration_key,
          status = excluded.status,
          archived_at = excluded.archived_at,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          card_json = excluded.card_json
      `;
    }
  });

  const migrateLegacyFiles = Effect.fn("BotStore.migrateLegacyFiles")(function* () {
    const importedAt = DateTime.formatIso(yield* DateTime.now);

    const queuePath = path.join(botsRootDir, "queue.json");
    if ((yield* fs.exists(queuePath)) && !(yield* hasImported("queue"))) {
      const raw = yield* fs.readFileString(queuePath).pipe(Effect.orElseSucceed(() => ""));
      if (raw.trim().length > 0) {
        const backupPath = yield* ensureBackup(queuePath, "queue.json");
        const decoded = yield* decodeLegacyQueue(raw).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("Skipped unreadable legacy bot queue.json during SQLite migration", {
              error,
            }),
          ),
          Effect.option,
        );
        if (decoded._tag === "Some") {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM bot_queue`;
              for (let i = 0; i < decoded.value.length; i++) {
                const item = decoded.value[i]!;
                const entryJson = yield* encodeJsonString(item);
                yield* sql`
                  INSERT INTO bot_queue (seq, id, kind, bot_id, held, held_reason, entry_json)
                  VALUES (
                    ${i},
                    ${item.id},
                    ${item.kind},
                    ${item.botId},
                    ${item.held ? 1 : 0},
                    ${item.heldReason ?? null},
                    ${entryJson}
                  )
                `;
              }
              yield* sql`
                INSERT INTO bot_storage_imports (source_key, source_path, backup_path, item_count, imported_at)
                VALUES ('queue', ${queuePath}, ${backupPath}, ${decoded.value.length}, ${importedAt})
              `;
            }),
          );
        }
      }
    }

    const dispatchesPath = path.join(botsRootDir, "dispatches.json");
    if ((yield* fs.exists(dispatchesPath)) && !(yield* hasImported("dispatches"))) {
      const raw = yield* fs.readFileString(dispatchesPath);
      if (raw.trim().length > 0) {
        const backupPath = yield* ensureBackup(dispatchesPath, "dispatches.json");
        const decoded = yield* decodeLegacyDispatches(raw);
        const entries: ReadonlyArray<StoredDispatchEntry> = decoded.map((item) =>
          "card" in item
            ? item.contextPack !== undefined
              ? { card: item.card, contextPack: item.contextPack }
              : { card: item.card }
            : { card: item },
        );
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const [maxRow] = yield* sql<{ readonly max_seq: number | null }>`
              SELECT MAX(seq) AS max_seq FROM bot_dispatches
            `;
            let seq = (maxRow?.max_seq ?? -1) + 1;
            for (const entry of entries) {
              yield* insertDispatchUnlocked(entry, seq++);
            }
            yield* sql`
              INSERT INTO bot_storage_imports (source_key, source_path, backup_path, item_count, imported_at)
              VALUES ('dispatches', ${dispatchesPath}, ${backupPath}, ${entries.length}, ${importedAt})
            `;
          }),
        );
      }
    }

    const dirEntries = yield* fs
      .readDirectory(botsRootDir)
      .pipe(Effect.orElseSucceed(() => [] as string[]));
    for (const entry of dirEntries) {
      if (entry === ".legacy-backup") continue;
      const jsonPath = path.join(botsRootDir, entry, "bot.json");
      if (!(yield* fs.exists(jsonPath).pipe(Effect.orElseSucceed(() => false)))) continue;
      const raw = yield* fs.readFileString(jsonPath).pipe(Effect.orElseSucceed(() => ""));
      if (!raw.trim()) continue;
      const sourceKey = `bot:${entry}`;
      if (yield* hasImported(sourceKey)) continue;
      const backupPath = yield* ensureBackup(jsonPath, path.join(entry, "bot.json"));
      const decoded = yield* decodeLegacyBot(raw).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("Skipped unreadable legacy bot.json during SQLite migration", {
            botDir: entry,
            error,
          }),
        ),
        Effect.option,
      );
      if (decoded._tag === "None") continue;
      const rawBot = decoded.value;
      const sessions = rawBot.sessions ?? [];
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* insertBotUnlocked(rawBot);
          if (sessions.length > 0) {
            for (let sIdx = 0; sIdx < sessions.length; sIdx++) {
              const session = sessions[sIdx]!;
              yield* insertSessionMetaUnlocked(rawBot.id, session, sIdx);
              for (let mIdx = 0; mIdx < session.messages.length; mIdx++) {
                yield* insertMessageUnlocked(rawBot.id, session.id, mIdx, session.messages[mIdx]!);
              }
            }
          } else if (rawBot.messages.length > 0) {
            // Mirror BotService legacy normalization: keep only direct messages and derive title.
            const directMessages = rawBot.messages.filter(
              (message) => message.dispatchId === undefined,
            );
            if (directMessages.length > 0) {
              const firstUser = directMessages.find((message) => message.role === "user");
              const cleaned = firstUser?.text.replace(/\s+/g, " ").trim() ?? "";
              const derivedTitle = cleaned
                ? cleaned.length > 28
                  ? `${cleaned.slice(0, 28)}…`
                  : cleaned
                : firstUser?.attachments?.[0]
                  ? firstUser.attachments.length > 1
                    ? `${firstUser.attachments[0].name} 等 ${firstUser.attachments.length} 个附件`
                    : firstUser.attachments[0].name
                  : "默认对话";
              const legacySessionId = `sess_default_${rawBot.id}` as BotSessionId;
              const legacySession: BotSession = {
                id: legacySessionId,
                title: derivedTitle,
                messages: directMessages,
                createdAt: rawBot.createdAt,
                updatedAt: directMessages.at(-1)?.createdAt ?? rawBot.updatedAt,
              };
              yield* insertSessionMetaUnlocked(rawBot.id, legacySession, 0);
              for (let mIdx = 0; mIdx < directMessages.length; mIdx++) {
                yield* insertMessageUnlocked(
                  rawBot.id,
                  legacySessionId,
                  mIdx,
                  directMessages[mIdx]!,
                );
              }
            }
          }
          yield* sql`
            INSERT INTO bot_storage_imports (source_key, source_path, backup_path, item_count, imported_at)
            VALUES (${sourceKey}, ${jsonPath}, ${backupPath}, ${sessions.length || 1}, ${importedAt})
          `;
        }),
      );
    }
  }, Effect.mapError(toBotError));

  const loadAll: BotStore["loadAll"] = Effect.fn("BotStore.loadAll")(function* () {
    yield* migrateLegacyFiles();

    const botRows = yield* sql<BotRow>`
      SELECT id, name, paused, created_at, updated_at, record_json
      FROM bots
      ORDER BY created_at ASC, id ASC
    `;
    const sessionRows = yield* sql<BotSessionRow>`
      SELECT id, bot_id, title, archived_at, created_at, updated_at, sort_order, meta_json
      FROM bot_sessions
      ORDER BY bot_id ASC, updated_at DESC, sort_order ASC
    `;
    const messageRows = yield* sql<BotSessionMessageRow>`
      SELECT id, bot_id, session_id, seq, message_json
      FROM bot_session_messages
      ORDER BY session_id ASC, seq ASC
    `;
    const messagesBySession = new Map<string, BotChatMessage[]>();
    for (const row of messageRows) {
      const msg = yield* decodeMessage(row.message_json);
      const list = messagesBySession.get(row.session_id);
      if (list) list.push(msg);
      else messagesBySession.set(row.session_id, [msg]);
    }
    const sessionsByBot = new Map<string, BotSession[]>();
    for (const row of sessionRows) {
      const meta = (yield* decodeJsonString(row.meta_json)) as Omit<
        BotSession,
        "id" | "title" | "archivedAt" | "createdAt" | "updatedAt" | "messages"
      >;
      const session: BotSession = {
        ...meta,
        id: row.id as BotSessionId,
        title: row.title,
        ...(row.archived_at ? { archivedAt: row.archived_at as IsoDateTime } : {}),
        createdAt: row.created_at as IsoDateTime,
        updatedAt: row.updated_at as IsoDateTime,
        messages: messagesBySession.get(row.id) ?? [],
      };
      const list = sessionsByBot.get(row.bot_id);
      if (list) list.push(session);
      else sessionsByBot.set(row.bot_id, [session]);
    }
    const bots: StoredBotRecord[] = [];
    for (const row of botRows) {
      const base = (yield* decodeJsonString(row.record_json)) as Omit<
        StoredBotRecord,
        "sessions" | "messages"
      >;
      const sessions = sessionsByBot.get(row.id) ?? [];
      bots.push({
        ...base,
        updatedAt: row.updated_at as IsoDateTime,
        paused: row.paused === 1,
        sessions,
        messages: sessions[0]?.messages ?? [],
      });
    }

    const dispatchRows = yield* sql<BotDispatchRow>`
      SELECT id, bot_id, collaboration_key, seq, status, archived_at, created_at, updated_at, card_json, context_pack_json
      FROM bot_dispatches
      ORDER BY seq ASC
    `;
    dispatchSeqById.clear();
    let maxSeq = -1;
    const dispatches: StoredDispatchEntry[] = [];
    for (const row of dispatchRows) {
      dispatchSeqById.set(row.id, row.seq);
      if (row.seq > maxSeq) maxSeq = row.seq;
      const baseCard = yield* decodeCard(row.card_json);
      const card: BotDispatchRequest = {
        ...baseCard,
        ...(row.archived_at ? { archivedAt: row.archived_at as IsoDateTime } : {}),
      };
      const contextPack = row.context_pack_json
        ? ((yield* decodeJsonString(row.context_pack_json)) as BotContextPack)
        : undefined;
      dispatches.push(contextPack ? { card, contextPack } : { card });
    }
    nextDispatchSeq = maxSeq + 1;

    const queueRows = yield* sql<BotQueueRow>`
      SELECT seq, entry_json FROM bot_queue ORDER BY seq ASC
    `;
    const queue: PersistedBotQueueEntry[] = [];
    for (const row of queueRows) {
      queue.push((yield* decodeJsonString(row.entry_json)) as PersistedBotQueueEntry);
    }

    return { bots, dispatches, queue };
  }, Effect.mapError(toBotError));

  const saveBotDiff: BotStore["saveBotDiff"] = Effect.fn("BotStore.saveBotDiff")(function* (
    prev,
    next,
  ) {
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!prev) {
          yield* insertBotUnlocked(next);
        } else if (!shallowEqualBotMeta(prev, next)) {
          yield* insertBotUnlocked(next);
        } else if (prev.updatedAt !== next.updatedAt) {
          yield* sql`UPDATE bots SET updated_at = ${next.updatedAt} WHERE id = ${next.id}`;
        }

        const prevSessions = prev?.sessions ?? [];
        const nextSessions = next.sessions ?? [];
        const prevSessionById = new Map<
          string,
          { readonly session: BotSession; readonly idx: number }
        >();
        for (let i = 0; i < prevSessions.length; i++) {
          const s = prevSessions[i]!;
          prevSessionById.set(s.id, { session: s, idx: i });
        }
        const nextSessionIds = new Set(nextSessions.map((s) => s.id));
        for (const old of prevSessions) {
          if (!nextSessionIds.has(old.id)) {
            yield* sql`DELETE FROM bot_sessions WHERE id = ${old.id} AND bot_id = ${next.id}`;
          }
        }

        for (let i = 0; i < nextSessions.length; i++) {
          const session = nextSessions[i]!;
          const previous = prevSessionById.get(session.id);
          if (!previous) {
            yield* insertSessionMetaUnlocked(next.id, session, i);
            for (let mIdx = 0; mIdx < session.messages.length; mIdx++) {
              yield* insertMessageUnlocked(next.id, session.id, mIdx, session.messages[mIdx]!);
            }
            continue;
          }
          if (previous.session === session) {
            if (previous.idx !== i) {
              yield* sql`
                UPDATE bot_sessions SET sort_order = ${i} WHERE id = ${session.id} AND bot_id = ${next.id}
              `;
            }
            continue;
          }
          if (previous.idx !== i || !shallowEqualSessionMeta(previous.session, session)) {
            yield* insertSessionMetaUnlocked(next.id, session, i);
          }
          const prevMsgs = previous.session.messages;
          const nextMsgs = session.messages;
          if (prevMsgs === nextMsgs) continue;
          const prefixCompatible =
            nextMsgs.length >= prevMsgs.length &&
            prevMsgs.every((msg, idx) => msg.id === nextMsgs[idx]!.id);
          if (prefixCompatible) {
            for (let mIdx = 0; mIdx < nextMsgs.length; mIdx++) {
              const msg = nextMsgs[mIdx]!;
              if (mIdx >= prevMsgs.length || prevMsgs[mIdx] !== msg) {
                yield* insertMessageUnlocked(next.id, session.id, mIdx, msg);
              }
            }
          } else {
            yield* sql`DELETE FROM bot_session_messages WHERE session_id = ${session.id}`;
            for (let mIdx = 0; mIdx < nextMsgs.length; mIdx++) {
              yield* insertMessageUnlocked(next.id, session.id, mIdx, nextMsgs[mIdx]!);
            }
          }
        }
      }),
    );
  }, Effect.mapError(toBotError));

  const deleteBot: BotStore["deleteBot"] = Effect.fn("BotStore.deleteBot")(function* (botId) {
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM bot_queue WHERE bot_id = ${botId}`;
        yield* sql`DELETE FROM bots WHERE id = ${botId}`;
      }),
    );
  }, Effect.mapError(toBotError));

  const setSessionsArchivedBatch: BotStore["setSessionsArchivedBatch"] = Effect.fn(
    "BotStore.setSessionsArchivedBatch",
  )(function* ({ botId, sessionIds, archivedAt, updatedAt }) {
    if (sessionIds.length === 0) return;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const sessionId of sessionIds) {
          yield* sql`
            UPDATE bot_sessions
            SET archived_at = ${archivedAt}
            WHERE id = ${sessionId} AND bot_id = ${botId}
          `;
        }
        yield* sql`UPDATE bots SET updated_at = ${updatedAt} WHERE id = ${botId}`;
      }),
    );
  }, Effect.mapError(toBotError));

  const upsertDispatch: BotStore["upsertDispatch"] = Effect.fn("BotStore.upsertDispatch")(
    function* (entry) {
      const existingSeq = dispatchSeqById.get(entry.card.id);
      const seq = existingSeq ?? nextDispatchSeq;
      yield* insertDispatchUnlocked(entry, seq);
      if (existingSeq === undefined) nextDispatchSeq = seq + 1;
      dispatchSeqById.set(entry.card.id, seq);
    },
    Effect.mapError(toBotError),
  );

  const upsertDispatchesBatch: BotStore["upsertDispatchesBatch"] = Effect.fn(
    "BotStore.upsertDispatchesBatch",
  )(function* (entries) {
    if (entries.length === 0) return;
    let localNextSeq = nextDispatchSeq;
    const assigned: Array<readonly [string, number]> = [];
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const entry of entries) {
          const existingSeq = dispatchSeqById.get(entry.card.id);
          const seq = existingSeq ?? localNextSeq++;
          yield* insertDispatchUnlocked(entry, seq);
          assigned.push([entry.card.id, seq]);
        }
      }),
    );
    nextDispatchSeq = localNextSeq;
    for (const [id, seq] of assigned) {
      dispatchSeqById.set(id, seq);
    }
  }, Effect.mapError(toBotError));

  const setDispatchArchived: BotStore["setDispatchArchived"] = Effect.fn(
    "BotStore.setDispatchArchived",
  )(function* (botId, dispatchId, archivedAt) {
    yield* sql`
      UPDATE bot_dispatches
      SET archived_at = ${archivedAt}
      WHERE id = ${dispatchId} AND bot_id = ${botId}
    `;
  }, Effect.mapError(toBotError));

  const setDispatchesArchivedBatch: BotStore["setDispatchesArchivedBatch"] = Effect.fn(
    "BotStore.setDispatchesArchivedBatch",
  )(function* (botId, dispatchIds, archivedAt) {
    if (dispatchIds.length === 0) return;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const dispatchId of dispatchIds) {
          yield* sql`
            UPDATE bot_dispatches
            SET archived_at = ${archivedAt}
            WHERE id = ${dispatchId} AND bot_id = ${botId}
          `;
        }
      }),
    );
  }, Effect.mapError(toBotError));

  const replaceQueue: BotStore["replaceQueue"] = Effect.fn("BotStore.replaceQueue")(function* (
    entries,
  ) {
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM bot_queue`;
        for (let i = 0; i < entries.length; i++) {
          const item = entries[i]!;
          const entryJson = yield* encodeJsonString(item);
          yield* sql`
            INSERT INTO bot_queue (seq, id, kind, bot_id, held, held_reason, entry_json)
            VALUES (
              ${i},
              ${item.id},
              ${item.kind},
              ${item.botId},
              ${item.held ? 1 : 0},
              ${item.heldReason ?? null},
              ${entryJson}
            )
          `;
        }
      }),
    );
  }, Effect.mapError(toBotError));

  const BOT_GROUPS_INITIALIZED_KEY = "bot_groups_initialized";

  const loadGroupsUnlocked = Effect.fnUntraced(function* () {
    const initRows = yield* sql<{ readonly source_key: string }>`
      SELECT source_key FROM bot_storage_imports WHERE source_key = ${BOT_GROUPS_INITIALIZED_KEY}
    `;
    const groupRows = yield* sql<{
      readonly id: string;
      readonly name: string;
      readonly sort_order: number;
    }>`
      SELECT id, name, sort_order FROM bot_groups ORDER BY sort_order ASC, created_at ASC, id ASC
    `;
    const memberRows = yield* sql<{
      readonly group_id: string;
      readonly bot_id: string;
      readonly sort_order: number;
    }>`
      SELECT group_id, bot_id, sort_order FROM bot_group_members ORDER BY group_id ASC, sort_order ASC, bot_id ASC
    `;
    const membersByGroup = new Map<string, BotId[]>();
    for (const row of memberRows) {
      const list = membersByGroup.get(row.group_id);
      const id = BotId.make(row.bot_id);
      if (list) list.push(id);
      else membersByGroup.set(row.group_id, [id]);
    }
    return {
      initialized: initRows.length > 0 || groupRows.length > 0,
      groups: groupRows.map((row) => ({
        id: row.id,
        name: row.name,
        botIds: membersByGroup.get(row.id) ?? [],
      })),
    };
  });

  const markGroupsInitializedUnlocked = Effect.fnUntraced(function* (nowIso: IsoDateTime) {
    yield* sql`
      INSERT INTO bot_storage_imports (source_key, source_path, backup_path, item_count, imported_at)
      VALUES (${BOT_GROUPS_INITIALIZED_KEY}, 'bot_groups', NULL, 0, ${nowIso})
      ON CONFLICT(source_key) DO NOTHING
    `;
  });

  const normalizeGroupOrderUnlocked = Effect.fnUntraced(function* (
    orderedIds: ReadonlyArray<string>,
  ) {
    for (let i = 0; i < orderedIds.length; i++) {
      yield* sql`UPDATE bot_groups SET sort_order = ${i} WHERE id = ${orderedIds[i]!}`;
    }
  });

  const loadGroups: BotStore["loadGroups"] = Effect.fn("BotStore.loadGroups")(
    () => loadGroupsUnlocked(),
    Effect.mapError(toBotError),
  );

  const changeGroups: BotStore["changeGroups"] = Effect.fn("BotStore.changeGroups")(function* (
    change,
    options,
  ) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const current = yield* loadGroupsUnlocked();
        const existingBotRows = yield* sql<{ readonly id: string }>`SELECT id FROM bots`;
        const existingBotIds = new Set(existingBotRows.map((row) => row.id));
        const hasDuplicateName = (candidate: string, ignoreGroupId?: string) => {
          const folded = candidate.toLocaleLowerCase();
          return current.groups.some(
            (group) =>
              group.id !== ignoreGroupId && group.name.trim().toLocaleLowerCase() === folded,
          );
        };

        switch (change.type) {
          case "create": {
            const name = change.name.trim();
            if (!name) {
              return yield* new BotError({ message: "分组名称不能为空。" });
            }
            if (hasDuplicateName(name)) {
              return yield* new BotError({ message: "已存在同名分组，请换一个名称。" });
            }
            const groupId = yield* options.newGroupId();
            yield* sql`
              INSERT INTO bot_groups (id, name, sort_order, created_at)
              VALUES (${groupId}, ${name}, ${current.groups.length}, ${options.nowIso})
            `;
            const seen = new Set<string>();
            let order = 0;
            for (const botId of change.initialBotIds ?? []) {
              if (seen.has(botId) || !existingBotIds.has(botId)) continue;
              seen.add(botId);
              yield* sql`
                INSERT INTO bot_group_members (group_id, bot_id, sort_order)
                VALUES (${groupId}, ${botId}, ${order++})
                ON CONFLICT(bot_id) DO UPDATE SET
                  group_id = excluded.group_id,
                  sort_order = excluded.sort_order
              `;
            }
            yield* markGroupsInitializedUnlocked(options.nowIso);
            const snapshot = yield* loadGroupsUnlocked();
            return { snapshot, createdGroupId: groupId };
          }

          case "rename": {
            const target = current.groups.find((group) => group.id === change.groupId);
            if (!target) {
              return yield* new BotError({ message: "分组不存在或已被解散。" });
            }
            const name = change.name.trim();
            if (!name) {
              return yield* new BotError({ message: "分组名称不能为空。" });
            }
            if (hasDuplicateName(name, change.groupId)) {
              return yield* new BotError({ message: "已存在同名分组，请换一个名称。" });
            }
            yield* sql`UPDATE bot_groups SET name = ${name} WHERE id = ${change.groupId}`;
            yield* markGroupsInitializedUnlocked(options.nowIso);
            return { snapshot: yield* loadGroupsUnlocked() };
          }

          case "delete": {
            yield* sql`DELETE FROM bot_groups WHERE id = ${change.groupId}`;
            const remainingIds = current.groups
              .filter((group) => group.id !== change.groupId)
              .map((group) => group.id);
            yield* normalizeGroupOrderUnlocked(remainingIds);
            yield* markGroupsInitializedUnlocked(options.nowIso);
            return { snapshot: yield* loadGroupsUnlocked() };
          }

          case "move": {
            const ids = current.groups.map((group) => group.id);
            const index = ids.indexOf(change.groupId);
            if (index === -1) {
              return yield* new BotError({ message: "分组不存在或已被解散。" });
            }
            const nextIndex = change.direction === "up" ? index - 1 : index + 1;
            if (nextIndex >= 0 && nextIndex < ids.length) {
              const moved = ids[index]!;
              ids[index] = ids[nextIndex]!;
              ids[nextIndex] = moved;
              yield* normalizeGroupOrderUnlocked(ids);
            }
            yield* markGroupsInitializedUnlocked(options.nowIso);
            return { snapshot: yield* loadGroupsUnlocked() };
          }

          case "reorder": {
            const existingIds = current.groups.map((group) => group.id);
            const existingSet = new Set(existingIds);
            const ordered: string[] = [];
            const seen = new Set<string>();
            for (const id of change.groupIds) {
              if (existingSet.has(id) && !seen.has(id)) {
                seen.add(id);
                ordered.push(id);
              }
            }
            for (const id of existingIds) {
              if (!seen.has(id)) ordered.push(id);
            }
            yield* normalizeGroupOrderUnlocked(ordered);
            yield* markGroupsInitializedUnlocked(options.nowIso);
            return { snapshot: yield* loadGroupsUnlocked() };
          }

          case "assign": {
            if (change.groupId !== null) {
              const exists = current.groups.some((group) => group.id === change.groupId);
              if (!exists) {
                return yield* new BotError({ message: "目标分组不存在或已被解散。" });
              }
            }
            if (!existingBotIds.has(change.botId)) {
              return yield* new BotError({ message: "Bot 不存在或已被删除。" });
            }
            if (change.groupId === null) {
              yield* sql`DELETE FROM bot_group_members WHERE bot_id = ${change.botId}`;
            } else {
              const [maxRow] = yield* sql<{ readonly max_order: number | null }>`
                SELECT MAX(sort_order) AS max_order FROM bot_group_members WHERE group_id = ${change.groupId}
              `;
              const nextOrder = (maxRow?.max_order ?? -1) + 1;
              yield* sql`
                INSERT INTO bot_group_members (group_id, bot_id, sort_order)
                VALUES (${change.groupId}, ${change.botId}, ${nextOrder})
                ON CONFLICT(bot_id) DO UPDATE SET
                  group_id = excluded.group_id,
                  sort_order = excluded.sort_order
              `;
            }
            yield* markGroupsInitializedUnlocked(options.nowIso);
            return { snapshot: yield* loadGroupsUnlocked() };
          }

          case "batchAssign": {
            const target = current.groups.find((group) => group.id === change.groupId);
            if (!target) {
              return yield* new BotError({ message: "目标分组不存在或已被解散。" });
            }
            const alreadyInGroup = new Set<string>(target.botIds);
            const [maxRow] = yield* sql<{ readonly max_order: number | null }>`
              SELECT MAX(sort_order) AS max_order FROM bot_group_members WHERE group_id = ${change.groupId}
            `;
            let nextOrder = (maxRow?.max_order ?? -1) + 1;
            const seen = new Set<string>();
            for (const botId of change.botIds) {
              if (seen.has(botId) || !existingBotIds.has(botId)) continue;
              seen.add(botId);
              if (alreadyInGroup.has(botId)) continue;
              yield* sql`
                INSERT INTO bot_group_members (group_id, bot_id, sort_order)
                VALUES (${change.groupId}, ${botId}, ${nextOrder++})
                ON CONFLICT(bot_id) DO UPDATE SET
                  group_id = excluded.group_id,
                  sort_order = excluded.sort_order
              `;
            }
            yield* markGroupsInitializedUnlocked(options.nowIso);
            return { snapshot: yield* loadGroupsUnlocked() };
          }

          case "migrateIfEmpty": {
            if (current.initialized) {
              return { snapshot: current, migrated: false };
            }
            const seenNames = new Set<string>();
            const seenGroupIds = new Set<string>();
            const seenBotIds = new Set<string>();
            const sanitized: BotGroup[] = [];
            for (const group of change.groups) {
              const name = group.name.trim();
              if (!name) continue;
              const folded = name.toLocaleLowerCase();
              if (seenNames.has(folded)) continue;
              seenNames.add(folded);
              let groupId = group.id.trim();
              if (!groupId || seenGroupIds.has(groupId)) {
                groupId = yield* options.newGroupId();
              }
              seenGroupIds.add(groupId);
              const botIds: BotId[] = [];
              for (const botId of group.botIds) {
                if (seenBotIds.has(botId) || !existingBotIds.has(botId)) continue;
                seenBotIds.add(botId);
                botIds.push(botId);
              }
              sanitized.push({ id: groupId, name, botIds });
            }
            if (sanitized.length === 0) {
              return { snapshot: current, migrated: false };
            }
            for (let gIdx = 0; gIdx < sanitized.length; gIdx++) {
              const group = sanitized[gIdx]!;
              yield* sql`
                INSERT INTO bot_groups (id, name, sort_order, created_at)
                VALUES (${group.id}, ${group.name}, ${gIdx}, ${options.nowIso})
              `;
              for (let mIdx = 0; mIdx < group.botIds.length; mIdx++) {
                yield* sql`
                  INSERT INTO bot_group_members (group_id, bot_id, sort_order)
                  VALUES (${group.id}, ${group.botIds[mIdx]!}, ${mIdx})
                `;
              }
            }
            yield* markGroupsInitializedUnlocked(options.nowIso);
            return { snapshot: yield* loadGroupsUnlocked(), migrated: true };
          }
        }
      }),
    );
  }, Effect.mapError(toBotError));

  return {
    loadAll,
    saveBotDiff,
    deleteBot,
    setSessionsArchivedBatch,
    upsertDispatch,
    upsertDispatchesBatch,
    setDispatchArchived,
    setDispatchesArchivedBatch,
    replaceQueue,
    loadGroups,
    changeGroups,
  };
}
