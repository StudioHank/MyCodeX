import { assert, it } from "@effect/vitest";
import {
  ContextTransferId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ContextHandoffService from "./ContextHandoffService.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { ProjectionStoreThreadNotFoundError } from "./ProjectionStore.ts";

const layerTest = ContextHandoffService.layer.pipe(Layer.provide(IdAllocator.layer));

function importedItem(
  input:
    | {
        readonly role: "user";
        readonly id: string;
        readonly text: string;
        readonly ordinal: number;
      }
    | {
        readonly role: "assistant";
        readonly id: string;
        readonly text: string;
        readonly ordinal: number;
      },
): OrchestrationV2TurnItem {
  const now = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
  const base = {
    id: TurnItemId.make(`turn-item:${input.id}`),
    threadId: ThreadId.make("thread:legacy-context"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: "completed" as const,
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    messageId: MessageId.make(`message:${input.id}`),
    text: input.text,
  };
  return input.role === "user"
    ? {
        ...base,
        createdBy: "user",
        creationSource: "server",
        type: "user_message",
        inputIntent: "turn_start",
        attachments: [],
      }
    : {
        ...base,
        type: "assistant_message",
        streaming: false,
      };
}

it.layer(layerTest)("ContextHandoffService legacy import", (it) => {
  it.effect("prepares imported history for the first native v2 turn", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const handoff = yield* service.prepareLegacyImport({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:first-v2"),
        toProviderThreadId: ProviderThreadId.make("provider-thread:first-v2"),
        toProviderInstanceId: ProviderInstanceId.make("codex"),
        items: [
          importedItem({ role: "user", id: "one", text: "What did we decide?", ordinal: 1 }),
          importedItem({
            role: "assistant",
            id: "two",
            text: "We decided to keep the migration lightweight.",
            ordinal: 2,
          }),
        ],
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
      });

      assert.equal(handoff.strategy, "manual_context");
      assert.deepStrictEqual(handoff.fromProviderThreadIds, []);
      assert.include(handoff.summaryText, "What did we decide?");
      assert.include(handoff.summaryText, "keep the migration lightweight");
    }),
  );

  it.effect("preserves role attribution when truncating imported history", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const handoff = yield* service.prepareLegacyImport({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:first-v2"),
        toProviderThreadId: ProviderThreadId.make("provider-thread:first-v2"),
        toProviderInstanceId: ProviderInstanceId.make("codex"),
        items: [
          importedItem({
            role: "user",
            id: "long",
            text: `${"x".repeat(35_000)} retained final words`,
            ordinal: 1,
          }),
        ],
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
      });

      assert.isAtMost(handoff.summaryText.length, 32_000);
      assert.include(handoff.summaryText, "User:\n... retained final words");
      assert.notMatch(handoff.summaryText, /\n+x+ retained final words/);
    }),
  );

  it.effect("retains the newest oversized import even when it has no whitespace", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const handoff = yield* service.prepareLegacyImport({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:first-v2"),
        toProviderThreadId: ProviderThreadId.make("provider-thread:first-v2"),
        toProviderInstanceId: ProviderInstanceId.make("codex"),
        items: [
          importedItem({
            role: "assistant",
            id: "older",
            text: "older message",
            ordinal: 1,
          }),
          importedItem({
            role: "user",
            id: "long-single-token",
            text: `${"🧪".repeat(20_000)}LATEST_SINGLE_TOKEN`,
            ordinal: 2,
          }),
        ],
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
      });

      assert.include(
        handoff.history?.omittedItemIds ?? [],
        TurnItemId.make("turn-item:long-single-token"),
      );
      assert.isAtMost(handoff.summaryText.length, 32_000);
      assert.include(handoff.summaryText, "User:\n... ");
      assert.include(handoff.summaryText, "LATEST_SINGLE_TOKEN");
      assert.notInclude(handoff.summaryText, "\ufffd");
    }),
  );
});

it.layer(layerTest)("ContextHandoffService token cap", (it) => {
  it.effect("retains a long reply within the configured token cap", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const replyText = "Detailed plan.\n".repeat(1_400);
      const handoff = yield* service.prepareProviderHandoff({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:handoff"),
        transferId: null,
        fromProviderThreadIds: [ProviderThreadId.make("provider-thread:source")],
        toProviderThreadId: ProviderThreadId.make("provider-thread:target"),
        fromProviderInstanceId: ProviderInstanceId.make("codex"),
        toProviderInstanceId: ProviderInstanceId.make("claude"),
        coveredRunOrdinals: { from: 1, to: 1 },
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
        strategy: "full_thread_summary",
        items: [
          importedItem({ role: "user", id: "request", text: "Write a plan", ordinal: 1 }),
          importedItem({ role: "assistant", id: "long-reply", text: replyText, ordinal: 2 }),
        ],
      });
      assert.deepEqual(
        handoff.history?.messages.map((message) => message.text),
        ["Write a plan", replyText],
      );
      assert.equal(handoff.history?.omittedItems, 0);
    }),
  );
});

it.effect("caps the side chat context block without summarizing discarded parent history", () =>
  Effect.gen(function* () {
    const parentThreadId = ThreadId.make("thread:side-chat-parent");
    let summarizedItems = 0;
    const parentItems = Array.from({ length: 60 }, (_, index) => ({
      ...importedItem({
        role: index % 2 === 0 ? "user" : "assistant",
        id: `parent-${index}`,
        text: `item-${index} ${"x".repeat(228)}😀${"x".repeat(70)}`,
        ordinal: index,
      }),
      get text() {
        summarizedItems++;
        return `item-${index} ${"x".repeat(228)}😀${"x".repeat(70)}`;
      },
    }));
    const service = yield* ContextHandoffService.ContextHandoffServiceV2;
    const handoff = yield* service.prepareSideChatContext({
      parentThreadId,
      threadId: ThreadId.make("thread:side-chat"),
      targetRunId: RunId.make("run:side-chat"),
      transferId: ContextTransferId.make("transfer:side-chat"),
      toProviderThreadId: ProviderThreadId.make("provider-thread:side-chat"),
      fromProviderInstanceId: ProviderInstanceId.make("codex"),
      toProviderInstanceId: ProviderInstanceId.make("codex"),
      coveredRunOrdinals: { from: 1, to: 1 },
      parentItems,
      createdAt: DateTime.makeUnsafe(0),
    });
    const context = handoff.summaryText;
    assert.isBelow(summarizedItems, parentItems.length);

    assert.include(context, "- Earlier items truncated.");
    assert.notInclude(context, "item-0 ");
    assert.include(context, "- Assistant: item-59 ");
    assert.isAtMost(context.length, 8_000);
    assert.isTrue(context.isWellFormed());
    assert.isTrue(
      context.endsWith(
        `Use t3_thread_read on thread ${parentThreadId} to see the main thread's live state.`,
      ),
    );

    const framingOnly = ContextHandoffService.makeSideChatContext({
      parentThreadId,
      digest: [],
    });
    assert.isTrue(framingOnly.startsWith("You are in a side chat beside the main thread."));
    assert.notInclude(framingOnly, "Main thread activity");

    const multiFilePatch = ContextHandoffService.makeSideChatContext({
      parentThreadId,
      digest: [
        {
          id: TurnItemId.make("turn-item:patch"),
          threadId: parentThreadId,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 60,
          status: "completed",
          title: null,
          startedAt: null,
          completedAt: null,
          updatedAt: DateTime.makeUnsafe(0),
          type: "file_change",
          fileName: "src/a.ts",
          changes: [
            { operation: "update", path: "src/a.ts" },
            { operation: "add", path: "src/b.ts" },
            { operation: "update", path: "src/new.ts", oldPath: "src/old.ts" },
          ],
        },
      ],
    });
    assert.include(multiFilePatch, "- File change: src/a.ts, src/b.ts, src/new.ts");
  }).pipe(Effect.provide(layerTest)),
);

it("covers the run range of a very long delta", () => {
  const runs = [
    { id: RunId.make("run:long-delta-early"), ordinal: 2 },
    { id: RunId.make("run:long-delta-late"), ordinal: 5 },
  ];
  const items = Array.from({ length: 150_000 }, (_, index) => ({
    runId: runs[index % 2]!.id,
  }));

  assert.deepEqual(
    ContextHandoffService.visibleDeltaRunOrdinals({ runs }, [...items, { runId: null }]),
    { from: 2, to: 5 },
  );
});

it.effect("inherited history stops at a missing fork ancestor", () =>
  Effect.gen(function* () {
    const now = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
    const threadId = ThreadId.make("thread:fork-of-missing");
    const thread: OrchestrationV2AppThread = {
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId: ProjectId.make("project:fork-of-missing"),
      title: "Fork of a missing thread",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: {
        type: "run",
        threadId: ThreadId.make("thread:missing-ancestor"),
        runId: RunId.make("run:missing-ancestor"),
      },
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      deletedAt: null,
    };
    const items = yield* ContextHandoffService.readInheritedHandoffItems(
      {
        getForkSourceRunIds: () => Effect.succeed([]),
        getThreadRecords: (missing) =>
          Effect.fail(new ProjectionStoreThreadNotFoundError({ threadId: missing })),
      },
      thread,
    );
    assert.deepEqual(items, []);
  }),
);

const clearNow = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const clearAncestorId = ThreadId.make("thread:ancestor-before-clear");
const clearSourceId = ThreadId.make("thread:source-with-clear");
const clearAncestorRunId = RunId.make("run:ancestor-1");

function clearRun(id: RunId, threadId: ThreadId, ordinal: number, freshContext?: boolean) {
  return {
    id,
    threadId,
    ordinal,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    providerThreadId: ProviderThreadId.make(`pt:${id}`),
    userMessageId: MessageId.make(`msg:${id}`),
    rootNodeId: null as never,
    activeAttemptId: null,
    status: "completed" as const,
    queuePosition: null,
    requestedAt: clearNow,
    startedAt: clearNow,
    completedAt: clearNow,
    checkpointId: null,
    contextHandoffId: null,
    ...(freshContext ? { freshContext: true } : {}),
  };
}

function clearUserItem(
  id: string,
  threadId: ThreadId,
  runId: RunId,
  text: string,
  ordinal: number,
  scheduledTaskId?: string,
) {
  return {
    ...importedItem({ role: "user", id, text, ordinal }),
    threadId,
    runId,
    ...(scheduledTaskId === undefined ? {} : { scheduledTaskId }),
  } as OrchestrationV2TurnItem;
}

function clearThread(
  id: ThreadId,
  forkedFrom: OrchestrationV2AppThread["forkedFrom"],
): OrchestrationV2AppThread {
  return {
    createdBy: "user",
    creationSource: "web",
    id,
    projectId: ProjectId.make("project:clear-fork"),
    title: id,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: clearAncestorId },
    forkedFrom,
    createdAt: clearNow,
    updatedAt: clearNow,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    deletedAt: null,
  };
}

/** Portable fork history of a source forked from an ancestor, through its last run. */
const readClearFork = Effect.fn(function* (
  sourceRuns: ReadonlyArray<ReturnType<typeof clearRun>>,
  sourceItems: ReadonlyArray<OrchestrationV2TurnItem>,
) {
  const sourceThread = clearThread(clearSourceId, {
    type: "run",
    threadId: clearAncestorId,
    runId: clearAncestorRunId,
  });
  const fork = clearThread(ThreadId.make("thread:clear-fork"), {
    type: "run",
    threadId: clearSourceId,
    runId: sourceRuns.at(-1)!.id,
  });
  const store = {
    getForkSourceRunIds: (threadId: ThreadId) =>
      Effect.succeed(
        threadId === clearSourceId ? [clearAncestorRunId] : sourceRuns.map((run) => run.id),
      ),
    getThreadRecords: (threadId: ThreadId) =>
      Effect.succeed(
        (threadId === clearAncestorId
          ? {
              thread: clearThread(clearAncestorId, null),
              runs: [clearRun(clearAncestorRunId, clearAncestorId, 1)],
              attempts: [],
              turnItems: [
                clearUserItem("anc", clearAncestorId, clearAncestorRunId, "ancestor history", 1),
              ],
            }
          : {
              thread: sourceThread,
              runs: sourceRuns,
              attempts: [],
              turnItems: sourceItems,
            }) as never,
      ),
  };
  const items = yield* ContextHandoffService.readForkHistoryItems(
    store as never,
    { thread: sourceThread, runs: sourceRuns, attempts: [] } as never,
    sourceRuns.at(-1)!,
    fork,
  );
  return items.map((item) => (item.type === "user_message" ? item.text : ""));
});

it.effect("portable fork history stops at /clear (freshContext) and drops ancestor history", () =>
  Effect.gen(function* () {
    const before = RunId.make("run:source-1");
    const clear = RunId.make("run:source-2-clear");
    const texts = yield* readClearFork(
      [clearRun(before, clearSourceId, 1), clearRun(clear, clearSourceId, 2, true)],
      [
        clearUserItem("old", clearSourceId, before, "before clear", 1),
        clearUserItem("new", clearSourceId, clear, "after clear", 2),
      ],
    );
    assert.deepEqual(texts, ["after clear"]);
  }),
);

it.effect("portable fork history keeps history past a restarted scheduled fresh run", () =>
  Effect.gen(function* () {
    const before = RunId.make("run:source-1");
    const scheduled = RunId.make("run:source-2-scheduled");
    const after = RunId.make("run:source-3");
    // A steering restart points userMessageId at the steer, which carries no scheduledTaskId.
    const scheduledRun = {
      ...clearRun(scheduled, clearSourceId, 2, true),
      userMessageId: MessageId.make("message:steer"),
    };
    const texts = yield* readClearFork(
      [clearRun(before, clearSourceId, 1), scheduledRun, clearRun(after, clearSourceId, 3)],
      [
        clearUserItem("old", clearSourceId, before, "before schedule", 1),
        clearUserItem("sched", clearSourceId, scheduled, "scheduled prompt", 2, "task-1"),
        clearUserItem("steer", clearSourceId, scheduled, "steer", 3),
        clearUserItem("new", clearSourceId, after, "after schedule", 4),
      ],
    );
    assert.deepEqual(texts, [
      "ancestor history",
      "before schedule",
      "scheduled prompt",
      "steer",
      "after schedule",
    ]);
  }),
);

it.effect(
  "portable fork history includes completed bot_mention_reply entries in order and stops at /clear",
  () =>
    Effect.gen(function* () {
      const ancestorThreadId = ThreadId.make("thread:bot-mention-ancestor");
      const ancestorRun1 = RunId.make("run:bot-anc-1");
      const ancestorRun2 = RunId.make("run:bot-anc-2");
      const sourceThreadId = ThreadId.make("thread:bot-mention-source");
      const sourceRun1 = RunId.make("run:bot-src-1");
      const sourceRun2 = RunId.make("run:bot-src-2");
      const sourceRun3 = RunId.make("run:bot-src-3-clear");
      const forkId = ThreadId.make("thread:bot-mention-fork");
      const mentionHandoff = (
        threadId: ThreadId,
        runId: RunId,
        ordinal: number,
        messageId: string,
        replyText: string,
        itemId: string,
      ) => ({
        id: `handoff:bot-mention:${runId}` as never,
        transferId: null,
        threadId,
        targetRunId: runId,
        fromProviderThreadIds: [],
        toProviderThreadId: ProviderThreadId.make(`pt:${runId}`),
        coveredRunOrdinals: { from: ordinal, to: ordinal },
        strategy: "manual_context" as const,
        status: "ready" as const,
        summaryMessageId: MessageId.make(messageId),
        summaryText: replyText,
        history: {
          coverage: `Direct @Bot reply from thread ${threadId}, run ${ordinal}.`,
          omittedItems: 0,
          messages: [
            {
              role: "user" as const,
              text: "ignored duplicate user entry",
              runStatus: "completed",
              threadId,
              runId,
              itemId: TurnItemId.make(`${itemId}:u`),
              providerThreadId: null,
              status: "completed",
              kind: "bot_mention_user",
            },
            {
              role: "assistant" as const,
              text: replyText,
              runStatus: "completed",
              threadId,
              runId,
              itemId: TurnItemId.make(`${itemId}:r`),
              providerThreadId: null,
              status: "completed",
              kind: "bot_mention_reply",
            },
          ],
        },
        createdByProviderInstanceId: null,
        createdAt: clearNow,
        updatedAt: clearNow,
      });

      const ancestorThread = clearThread(ancestorThreadId, null);
      const sourceThread = clearThread(sourceThreadId, {
        type: "run",
        threadId: ancestorThreadId,
        runId: ancestorRun2,
      });
      const forkThread = clearThread(forkId, {
        type: "run",
        threadId: sourceThreadId,
        runId: sourceRun2,
      });
      const store = {
        getForkSourceRunIds: (threadId: ThreadId) =>
          Effect.succeed(
            threadId === sourceThreadId ? [ancestorRun1, ancestorRun2] : [sourceRun1, sourceRun2],
          ),
        getThreadRecords: (
          threadId: ThreadId,
          _fields: ReadonlyArray<string>,
          filter?: { readonly turnItemRunIds?: ReadonlyArray<RunId | null> },
        ) => {
          const allowedRunIds =
            filter?.turnItemRunIds === undefined ? null : new Set(filter.turnItemRunIds);
          const pick = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
            allowedRunIds === null ? items : items.filter((item) => allowedRunIds.has(item.runId));
          return Effect.succeed(
            (threadId === ancestorThreadId
              ? {
                  thread: ancestorThread,
                  runs: [
                    clearRun(ancestorRun1, ancestorThreadId, 1),
                    clearRun(ancestorRun2, ancestorThreadId, 2),
                  ],
                  attempts: [],
                  turnItems: pick([
                    clearUserItem("anc-u1", ancestorThreadId, ancestorRun1, "anc native q", 1),
                    clearUserItem("anc-u2", ancestorThreadId, ancestorRun2, "@Daisy anc q", 2),
                  ]),
                  contextHandoffs: [
                    mentionHandoff(
                      ancestorThreadId,
                      ancestorRun2,
                      2,
                      "msg:anc-2",
                      "[Daisy]: anc bot reply",
                      "item:anc-bot",
                    ),
                  ],
                }
              : {
                  thread: sourceThread,
                  runs: [
                    clearRun(sourceRun1, sourceThreadId, 1),
                    clearRun(sourceRun2, sourceThreadId, 2),
                    clearRun(sourceRun3, sourceThreadId, 3, true),
                  ],
                  attempts: [],
                  turnItems: pick([
                    clearUserItem("src-u1", sourceThreadId, sourceRun1, "@Bob src q1", 1),
                    clearUserItem("src-u2", sourceThreadId, sourceRun2, "src native q2", 2),
                    clearUserItem("src-u3", sourceThreadId, sourceRun3, "after clear", 3),
                  ]),
                  contextHandoffs: [
                    mentionHandoff(
                      sourceThreadId,
                      sourceRun1,
                      1,
                      "msg:src-1",
                      "[Bob]: src bot reply",
                      "item:src-bot",
                    ),
                  ],
                }) as never,
          );
        },
      };

      const inherited = yield* ContextHandoffService.readForkHistoryItems(
        store as never,
        {
          thread: sourceThread,
          runs: [
            clearRun(sourceRun1, sourceThreadId, 1),
            clearRun(sourceRun2, sourceThreadId, 2),
            clearRun(sourceRun3, sourceThreadId, 3, true),
          ],
          attempts: [],
        } as never,
        clearRun(sourceRun2, sourceThreadId, 2),
        forkThread,
      );
      assert.deepEqual(
        inherited.map((item) =>
          item.type === "user_message" || item.type === "assistant_message" ? item.text : "",
        ),
        [
          "anc native q",
          "@Daisy anc q",
          "[Daisy]: anc bot reply",
          "@Bob src q1",
          "[Bob]: src bot reply",
          "src native q2",
        ],
      );

      const clearedFork = clearThread(ThreadId.make("thread:bot-mention-cleared"), {
        type: "run",
        threadId: sourceThreadId,
        runId: sourceRun3,
      });
      const storeWithClear = {
        ...store,
        getForkSourceRunIds: (threadId: ThreadId) =>
          Effect.succeed(
            threadId === sourceThreadId
              ? [ancestorRun1, ancestorRun2]
              : threadId === clearedFork.id
                ? [sourceRun1, sourceRun2, sourceRun3]
                : [sourceRun1, sourceRun2],
          ),
      };
      const afterClear = yield* ContextHandoffService.readForkHistoryItems(
        storeWithClear as never,
        {
          thread: sourceThread,
          runs: [
            clearRun(sourceRun1, sourceThreadId, 1),
            clearRun(sourceRun2, sourceThreadId, 2),
            clearRun(sourceRun3, sourceThreadId, 3, true),
          ],
          attempts: [],
        } as never,
        clearRun(sourceRun3, sourceThreadId, 3, true),
        clearedFork,
      );
      assert.deepEqual(
        afterClear.map((item) =>
          item.type === "user_message" || item.type === "assistant_message" ? item.text : "",
        ),
        ["after clear"],
      );
    }),
);
