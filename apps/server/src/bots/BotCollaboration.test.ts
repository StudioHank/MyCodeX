import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotError,
  BotId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ContextHandoff,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as TestClock from "effect/testing/TestClock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { makeBotCollaborationTools } from "./BotCollaborationTools.ts";
import { makeBotContextPack } from "./BotDispatch.ts";
import { BotService } from "./BotService.ts";
import { botTestSqlLayer } from "./BotTestSqlLayer.ts";
import { projectBotContext } from "./ProjectBotCollaboration.ts";

it("builds hybrid context packs with recent messages and older excerpts", () => {
  const messages = Array.from({ length: 12 }, (_, idx) => ({
    role: idx % 2 === 0 ? "user" : "assistant",
    text: `message-${idx + 1}`,
  }));
  const pack = makeBotContextPack({
    source: {
      kind: "project",
      threadId: ThreadId.make("thread_1"),
      projectId: ProjectId.make("proj_1"),
      messageId: MessageId.make("msg_12"),
    },
    title: "Data governance",
    projectDirectory: "/repo/project",
    messages,
  });

  assert.strictEqual(pack.recentMessages.length, 8);
  assert.strictEqual(pack.recentMessages[0]?.text, "message-5");
  assert.include(pack.olderSummary, "message-1");
  assert.include(pack.olderSummary, "message-4");
  assert.notInclude(pack.olderSummary, "message-5");
  assert.strictEqual(pack.projectDirectory, "/repo/project");
});

it.effect(
  "returns a project mention handoff immediately and resumes only explicit reviews after all children settle",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-collab-" });
      const baseDir = path.join(rootDir, "bots-home");
      const projectDir = path.join(rootDir, "project-repo");
      const botsRoot = path.join(baseDir, "bots");
      yield* fs.makeDirectory(projectDir, { recursive: true });
      yield* fs.makeDirectory(botsRoot, { recursive: true });

      const layer = BotService.layer.pipe(
        Layer.provide(botTestSqlLayer),
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const create = (name: string) =>
          service
            .upsert({
              name,
              soul: `SOUL for ${name}`,
              primaryModel: "mock",
            })
            .pipe(Effect.map(({ bot }) => bot));
        const b1 = yield* create("Bot1");
        const b2 = yield* create("Bot2");
        const b3 = yield* create("Bot3");
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const receipt = yield* Deferred.make<unknown>();
        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.bot.id === b2.id) {
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
              return "finished";
            }
            const tools = makeBotCollaborationTools({
              execution: input,
              service,
              fs,
              path,
              privateBotsRoot: botsRoot,
            });
            const response = yield* tools!.call("dispatch_bots", {
              botIds: [b2.id],
              request: "Long task",
              mode: "handoff",
            });
            yield* Deferred.succeed(receipt, response);
            return "Forwarded";
          }),
        );
        const source = {
          kind: "project" as const,
          threadId: ThreadId.make("thread_forward"),
          projectId: ProjectId.make("proj_1"),
          messageId: MessageId.make("msg_forward"),
        };
        const parent = yield* service
          .dispatch({
            context: makeBotContextPack({
              source,
              title: "Forward",
              projectDirectory: projectDir,
              messages: [],
            }),
            request: "@Bot1 delegate",
            origin: "mention",
            botIds: [b1.id],
            sender: "Owner",
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(started);
        assert.isTrue(yield* Deferred.isDone(receipt), "dispatch_bots still waiting for the child");
        assert.include((yield* Deferred.await(receipt)) as object, {
          async: true,
          wakeOnSettle: false,
        });
        const [upstream] = yield* Fiber.join(parent);
        assert.strictEqual(upstream?.status, "completed");
        yield* TestClock.adjust("187 seconds");
        const child = (yield* service.list).dispatches?.find(
          (card) => card.parentId === upstream?.id,
        );
        assert.deepStrictEqual(child?.source, source);
        assert.strictEqual(child?.status, "running");
        yield* Deferred.succeed(release, undefined);
        const finished = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.dispatches?.some(
                (card) => card.id === child?.id && card.status === "completed",
              ) === true,
          ),
          Stream.runHead,
        );
        assert.strictEqual(finished._tag, "Some");

        const timeout = "Async bot dispatch timed out at the three-minute mark.";
        let summaries = 0;
        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.bot.id === b3.id)
              return yield* new BotError({ message: timeout, failureReason: "idle_timeout" });
            if (input.bot.id === b2.id) return "verified output";
            if (input.userText.includes("verified output")) {
              assert.include(input.userText, "idle_timeout");
              summaries++;
              return "Reviewed";
            }
            const tools = makeBotCollaborationTools({
              execution: input,
              service,
              fs,
              path,
              privateBotsRoot: botsRoot,
            });
            yield* tools!.call("dispatch_bots", {
              botIds: [b2.id, b3.id],
              request: "Check",
              wakeOnSettle: true,
            });
            return "Sent for review";
          }),
        );
        const [review] = yield* service.dispatch({
          context: makeBotContextPack({
            source,
            title: "Review",
            projectDirectory: projectDir,
            messages: [],
          }),
          request: "@Bot1 review both",
          origin: "mention",
          botIds: [b1.id],
          sender: "Owner",
        });
        assert.strictEqual(review?.result, "Reviewed");
        assert.strictEqual(summaries, 1);
        const failed = (yield* service.list).dispatches?.find(
          (card) => card.parentId === review?.id && card.botId === b3.id,
        );
        assert.strictEqual(failed?.status, "failed");
        assert.notInclude(failed?.result ?? "", timeout);
        assert.include(failed?.result ?? "", "超时");
        for (const cancelParent of [true, false]) {
          const childReady = yield* Deferred.make<string>();
          const allowFinish = yield* Deferred.make<void>();
          yield* service.registerTurnExecutor((input) =>
            Effect.gen(function* () {
              if (input.bot.id === b2.id) {
                yield* Deferred.succeed(childReady, input.dispatch!.card.id);
                yield* Deferred.await(allowFinish);
                return "Finished independently";
              }
              if (input.userText.includes("cancelled")) return "Cancellation reviewed";
              const tools = makeBotCollaborationTools({
                execution: input,
                service,
                fs,
                path,
                privateBotsRoot: botsRoot,
              });
              yield* tools!.call("dispatch_bots", {
                botIds: [b2.id],
                request: "Cancellable",
                wakeOnSettle: true,
              });
              return "Forwarded";
            }),
          );
          const [active] = yield* service.dispatch({
            context: makeBotContextPack({ source, title: "Cancel", messages: [] }),
            request: cancelParent ? "Stop parent" : "Stop child",
            origin: "mention",
            botIds: [b1.id],
            sender: "Owner",
            waitForCompletion: false,
          });
          const childId = yield* Deferred.await(childReady);
          yield* service.dispatchAction({
            id: cancelParent ? active!.id : childId,
            action: "cancel",
          });
          if (cancelParent) {
            const snapshot = (yield* service.list).dispatches;
            assert.strictEqual(
              snapshot?.find((card) => card.id === active!.id)?.status,
              "cancelled",
            );
            assert.strictEqual(snapshot?.find((card) => card.id === childId)?.status, "running");
          }
          yield* Deferred.succeed(allowFinish, undefined);
          const completion = yield* service.subscribeList().pipe(
            Stream.filter(
              (list) =>
                list.dispatches?.some(
                  (card) =>
                    card.id === (cancelParent ? childId : active!.id) &&
                    card.result ===
                      (cancelParent ? "Finished independently" : "Cancellation reviewed"),
                ) === true,
            ),
            Stream.runHead,
          );
          assert.strictEqual(completion._tag, "Some");
        }
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "scopes project file read tools to project dispatches and enforces depth confirmation at hop 4",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-collab-" });
      const baseDir = path.join(rootDir, "bots-home");
      const projectDir = path.join(rootDir, "project-repo");
      const botsRoot = path.join(baseDir, "bots");
      const outsideFile = path.join(rootDir, "secret.txt");
      yield* fs.makeDirectory(projectDir, { recursive: true });
      yield* fs.makeDirectory(botsRoot, { recursive: true });
      yield* fs.writeFileString(path.join(projectDir, "README.md"), "project spec");
      yield* fs.writeFileString(outsideFile, "do not read");

      const layer = BotService.layer.pipe(
        Layer.provide(botTestSqlLayer),
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(NodeServices.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const create = (name: string) =>
          service
            .upsert({
              name,
              soul: `SOUL for ${name}`,
              primaryModel: "mock",
            })
            .pipe(Effect.map(({ bot }) => bot));
        const b1 = yield* create("Bot1");
        const b2 = yield* create("Bot2");
        const b3 = yield* create("Bot3");
        const b4 = yield* create("Bot4");

        // Project-sourced tools can read project files, reject traversal, and reject private bot root.
        const projectTools = makeBotCollaborationTools({
          execution: {
            bot: b1,
            userText: "Inspect README",
            sender: "Owner",
            replyMessageId: "reply_1",
            context: makeBotContextPack({
              source: {
                kind: "project",
                threadId: ThreadId.make("thread_proj"),
                projectId: ProjectId.make("proj_1"),
                messageId: MessageId.make("msg_proj"),
              },
              title: "Project",
              projectDirectory: projectDir,
              messages: [],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: botsRoot,
        });
        assert.isDefined(projectTools);
        const listing = yield* projectTools!.call("project_list_files", { path: "." });
        assert.deepStrictEqual(listing, { entries: ["README.md"] });
        const readme = yield* projectTools!.call("project_read_file", { path: "README.md" });
        assert.deepStrictEqual(readme, { content: "project spec", truncated: false });
        const traversal = yield* projectTools!
          .call("project_read_file", { path: "../secret.txt" })
          .pipe(Effect.result);
        assert.strictEqual(traversal._tag, "Failure");
        if (traversal._tag === "Failure") {
          assert.include(traversal.failure.message, "outside the readable project scope");
        }

        // Bot-sourced tools cannot read project files.
        const botTools = makeBotCollaborationTools({
          execution: {
            bot: b1,
            userText: "Check",
            sender: "Owner",
            replyMessageId: "reply_2",
            context: makeBotContextPack({
              source: { kind: "bot", botId: BotId.make("bot_origin"), messageId: "msg_origin" },
              title: "Origin",
              messages: [],
            }),
          },
          service,
          fs,
          path,
          privateBotsRoot: botsRoot,
        });
        const deniedRead = yield* botTools!
          .call("project_read_file", { path: "README.md" })
          .pipe(Effect.result);
        assert.strictEqual(deniedRead._tag, "Failure");
        if (deniedRead._tag === "Failure") {
          assert.include(deniedRead.failure.message, "project-relative");
        }

        // Chain b1 -> b2 -> b3 -> b4 pauses at hop 4 for confirmation, then succeeds after confirm.
        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            const nextBot =
              input.bot.id === b1.id
                ? b2
                : input.bot.id === b2.id
                  ? b3
                  : input.bot.id === b3.id
                    ? b4
                    : undefined;
            if (nextBot && input.dispatch) {
              const children = yield* service.dispatch({
                context: input.dispatch.context,
                parent: input.dispatch,
                request: `Forward to ${nextBot.name}`,
                botIds: [nextBot.id],
                sender: input.sender,
              });
              assert.strictEqual(children[0]?.status, "completed");
            }
            return `done:${input.bot.name}`;
          }),
        );

        const running = yield* service
          .dispatch({
            context: makeBotContextPack({
              source: {
                kind: "project",
                threadId: ThreadId.make("thread_chain"),
                projectId: ProjectId.make("proj_1"),
                messageId: MessageId.make("msg_chain"),
              },
              title: "Chain",
              projectDirectory: projectDir,
              messages: [],
            }),
            request: "Start chain",
            botIds: [b1.id],
            sender: "Owner",
          })
          .pipe(Effect.forkChild);

        const confirmHead = yield* service.subscribeList().pipe(
          Stream.map((list) =>
            list.dispatches?.find(
              (card) => card.botId === b4.id && card.status === "needs_confirmation",
            ),
          ),
          Stream.filter((card): card is NonNullable<typeof card> => card !== undefined),
          Stream.runHead,
        );
        if (confirmHead._tag === "None") {
          return yield* Effect.die("Expected hop-4 confirmation dispatch");
        }
        yield* service.dispatchAction({ id: confirmHead.value.id, action: "confirm" });
        const finalCards = yield* Fiber.join(running);
        assert.strictEqual(finalCards[0]?.status, "completed");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "projectBotContext inherits messages from forked parent threads, respects /clear boundaries, and falls back to handoff summaries",
  () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe("2026-12-08T06:00:00.000Z");
      const projectId = ProjectId.make("proj_fork");
      const parentThreadId = ThreadId.make("thread_parent");
      const forkThreadId = ThreadId.make("thread_fork");
      const clearedForkThreadId = ThreadId.make("thread_fork_cleared");
      const handoffOnlyThreadId = ThreadId.make("thread_handoff_only");
      const parentRunId = RunId.make("run:parent:1");
      const forkPromptId = MessageId.make("msg_fork_prompt");
      const clearedRun1Id = RunId.make("run:cleared:1");
      const clearedRun2Id = RunId.make("run:cleared:2");
      const clearedOldMsgId = MessageId.make("msg_cleared_old");
      const clearedNewMsgId = MessageId.make("msg_cleared_new");
      const handoffMsgId = MessageId.make("msg_handoff_prompt");
      const providerInstanceId = ProviderInstanceId.make("antigravity");
      const providerThreadId = ProviderThreadId.make("pt_parent");
      const rootNodeId = NodeId.make("node_1");

      const makeThread = (
        id: ThreadId,
        forkedFrom: OrchestrationV2ThreadProjection["thread"]["forkedFrom"] = null,
      ): OrchestrationV2ThreadProjection["thread"] => ({
        createdBy: "user",
        creationSource: "web",
        id,
        projectId,
        title: "销售报表数据集质量问题排查",
        providerInstanceId,
        modelSelection: { instanceId: providerInstanceId, model: "gemini-4-hydrogen" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage:
          forkedFrom?.type === "run"
            ? {
                parentThreadId: forkedFrom.threadId,
                relationshipToParent: "fork",
                rootThreadId: parentThreadId,
              }
            : { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
        forkedFrom,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      });

      const makeRun = (
        id: RunId,
        threadId: ThreadId,
        ordinal: number,
        userMessageId: MessageId,
        status: OrchestrationV2Run["status"] = "completed",
        freshContext = false,
      ): OrchestrationV2Run => ({
        id,
        threadId,
        ordinal: ordinal as OrchestrationV2Run["ordinal"],
        providerInstanceId,
        modelSelection: { instanceId: providerInstanceId, model: "gemini-4-hydrogen" },
        providerThreadId,
        userMessageId,
        rootNodeId: null,
        activeAttemptId: null,
        status,
        requestedAt: now,
        startedAt: now,
        completedAt: status === "completed" ? now : null,
        checkpointId: null,
        contextHandoffId: null,
        ...(freshContext ? { freshContext: true } : {}),
      });

      const makeMsg = (
        id: MessageId,
        threadId: ThreadId,
        runId: RunId,
        role: "user" | "assistant",
        text: string,
      ): OrchestrationV2ConversationMessage => ({
        createdBy: role === "user" ? "user" : "agent",
        creationSource: role === "user" ? "web" : "provider",
        id,
        threadId,
        runId,
        nodeId: null,
        role,
        text,
        attachments: [],
        streaming: false,
        createdAt: now,
        updatedAt: now,
      });

      const parentTurnItems: ReadonlyArray<OrchestrationV2TurnItem> = [
        {
          id: TurnItemId.make("ti_u1"),
          threadId: parentThreadId,
          runId: parentRunId,
          nodeId: rootNodeId,
          providerThreadId,
          providerTurnId: ProviderTurnId.make("pturn_1"),
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("msg_parent_u1"),
          workflowScript: false,
          freshContext: false,
          inputIntent: "turn_start",
          text: "提取 13 张报表涉及的 HANA 视图全称",
          attachments: [],
        },
        {
          id: TurnItemId.make("ti_a1"),
          threadId: parentThreadId,
          runId: parentRunId,
          nodeId: rootNodeId,
          providerThreadId,
          providerTurnId: ProviderTurnId.make("pturn_1"),
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "assistant_message",
          messageId: MessageId.make("msg_parent_a1"),
          text: "1、战区业绩追踪：FR_SALES_D_103_2024",
          streaming: false,
        },
      ];

      const handoffRecord: OrchestrationV2ContextHandoff = {
        id: "handoff-1" as OrchestrationV2ContextHandoff["id"],
        transferId: null,
        threadId: handoffOnlyThreadId,
        targetRunId: RunId.make("run:handoff:1"),
        fromProviderThreadIds: [],
        toProviderThreadId: providerThreadId,
        coveredRunOrdinals: { from: 1, to: 1 },
        strategy: "full_thread_summary",
        status: "ready",
        summaryMessageId: null,
        summaryText: "Provider handoff summary: datasets FR_SALES_D_103_2024.",
        createdByProviderInstanceId: null,
        createdAt: now,
        updatedAt: now,
      };

      const forkRef = { type: "run" as const, threadId: parentThreadId, runId: parentRunId };
      const emptyProjectionFields = {
        providerSessions: [],
        plans: [],
        contextTransfers: [],
        visibleTurnItems: [],
        updatedAt: now,
      } as const;
      const storeByThread = new Map<ThreadId, OrchestrationV2ThreadProjection>([
        [
          parentThreadId,
          {
            ...emptyProjectionFields,
            thread: makeThread(parentThreadId),
            runs: [makeRun(parentRunId, parentThreadId, 1, MessageId.make("msg_parent_u1"))],
            attempts: [],
            nodes: [],
            messages: [],
            turnItems: parentTurnItems,
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
            subagents: [],
            contextHandoffs: [],
            checkpoints: [],
            checkpointScopes: [],
          },
        ],
        [
          forkThreadId,
          {
            ...emptyProjectionFields,
            thread: makeThread(forkThreadId, forkRef),
            runs: [makeRun(RunId.make("run:fork:1"), forkThreadId, 1, forkPromptId, "running")],
            attempts: [],
            nodes: [],
            messages: [
              makeMsg(
                forkPromptId,
                forkThreadId,
                RunId.make("run:fork:1"),
                "user",
                "你觉得可以从这些数据集中找出哪些数据质量问题？",
              ),
            ],
            turnItems: [],
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
            subagents: [],
            contextHandoffs: [],
            checkpoints: [],
            checkpointScopes: [],
          },
        ],
        [
          clearedForkThreadId,
          {
            ...emptyProjectionFields,
            thread: makeThread(clearedForkThreadId, forkRef),
            runs: [
              makeRun(clearedRun1Id, clearedForkThreadId, 1, clearedOldMsgId),
              makeRun(clearedRun2Id, clearedForkThreadId, 2, clearedNewMsgId, "running", true),
            ],
            attempts: [],
            nodes: [],
            messages: [
              makeMsg(
                clearedOldMsgId,
                clearedForkThreadId,
                clearedRun1Id,
                "user",
                "old before clear",
              ),
              makeMsg(
                clearedNewMsgId,
                clearedForkThreadId,
                clearedRun2Id,
                "user",
                "new after clear",
              ),
            ],
            turnItems: [],
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
            subagents: [],
            contextHandoffs: [],
            checkpoints: [],
            checkpointScopes: [],
          },
        ],
        [
          handoffOnlyThreadId,
          {
            ...emptyProjectionFields,
            thread: makeThread(handoffOnlyThreadId),
            runs: [
              makeRun(RunId.make("run:handoff:1"), handoffOnlyThreadId, 1, handoffMsgId, "running"),
            ],
            attempts: [],
            nodes: [],
            messages: [
              makeMsg(
                handoffMsgId,
                handoffOnlyThreadId,
                RunId.make("run:handoff:1"),
                "user",
                "分析这些数据集",
              ),
            ],
            turnItems: [],
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
            subagents: [],
            contextHandoffs: [handoffRecord],
            checkpoints: [],
            checkpointScopes: [],
          },
        ],
      ]);

      const projectionStore = {
        getForkSourceRunIds: () => Effect.succeed([parentRunId]),
        getThreadRecords: (threadId: ThreadId) => Effect.succeed(storeByThread.get(threadId)!),
      } as never;
      const projects = {
        getById: () =>
          Effect.succeedSome({
            id: projectId,
            title: "日常对话",
            workspaceRoot: "/workspace/daily",
          }),
      } as never;

      // 1. Forked thread inherits parent messages before its first user prompt
      const forkCtx = yield* projectBotContext({
        threadId: forkThreadId,
        messageId: forkPromptId,
        projectionStore,
        projects,
      });
      assert.deepStrictEqual(forkCtx.context.recentMessages, [
        { role: "user", text: "提取 13 张报表涉及的 HANA 视图全称" },
        { role: "assistant", text: "1、战区业绩追踪：FR_SALES_D_103_2024" },
      ]);

      // 2. /clear boundary prevents inherited or pre-clear messages from leaking
      const clearedCtx = yield* projectBotContext({
        threadId: clearedForkThreadId,
        messageId: clearedNewMsgId,
        projectionStore,
        projects,
      });
      assert.deepStrictEqual(clearedCtx.context.recentMessages, []);

      // 3. Fallback to context handoff summary when no direct or inherited messages exist
      const handoffCtx = yield* projectBotContext({
        threadId: handoffOnlyThreadId,
        messageId: handoffMsgId,
        projectionStore,
        projects,
      });
      assert.deepStrictEqual(handoffCtx.context.recentMessages, [
        { role: "system", text: "Provider handoff summary: datasets FR_SALES_D_103_2024." },
      ]);

      // 4. Direct @Bot mention replies stored in contextHandoffs are interleaved into subsequent @Bot context,
      // and attachments from the active prompt are forwarded.
      const mentionThreadId = ThreadId.make("thread:mention-followup");
      const firstMentionMsgId = MessageId.make("msg:mention:1");
      const secondMentionMsgId = MessageId.make("msg:mention:2");
      const attachment = {
        type: "file" as const,
        id: "att-1" as never,
        name: "数据治理-问题反馈.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        sizeBytes: 33_000,
      };
      storeByThread.set(mentionThreadId, {
        ...storeByThread.get(handoffOnlyThreadId)!,
        thread: { ...storeByThread.get(handoffOnlyThreadId)!.thread, id: mentionThreadId },
        runs: [
          makeRun(RunId.make("run:mention:1"), mentionThreadId, 1, firstMentionMsgId),
          makeRun(RunId.make("run:mention:2"), mentionThreadId, 2, secondMentionMsgId),
        ],
        messages: [
          makeMsg(
            firstMentionMsgId,
            mentionThreadId,
            RunId.make("run:mention:1"),
            "user",
            "@Daisy 梳理问题特点",
          ),
          {
            ...makeMsg(
              secondMentionMsgId,
              mentionThreadId,
              RunId.make("run:mention:2"),
              "user",
              "@Bob 基于刚才结论补充排查清单",
            ),
            attachments: [attachment],
          },
        ],
        contextHandoffs: [
          {
            ...handoffRecord,
            id: "handoff:bot-mention:run:mention:1" as never,
            threadId: mentionThreadId,
            targetRunId: RunId.make("run:mention:1"),
            summaryMessageId: firstMentionMsgId,
            summaryText: "[Daisy]: 核心集中在营销与主数据",
            history: {
              coverage: "Direct @Bot reply from thread thread:mention-followup, run 1.",
              omittedItems: 0,
              messages: [
                {
                  role: "user",
                  text: "@Daisy 梳理问题特点",
                  runStatus: "completed",
                  threadId: mentionThreadId,
                  runId: RunId.make("run:mention:1"),
                  itemId: TurnItemId.make("item:mention:u1"),
                  providerThreadId: null,
                  status: "completed",
                  kind: "bot_mention_user",
                },
                {
                  role: "assistant",
                  text: "[Daisy]: 核心集中在营销与主数据",
                  runStatus: "completed",
                  threadId: mentionThreadId,
                  runId: RunId.make("run:mention:1"),
                  itemId: TurnItemId.make("item:mention:r1"),
                  providerThreadId: null,
                  status: "completed",
                  kind: "bot_mention_reply",
                },
              ],
            },
          },
        ],
      });
      const mentionFollowUpCtx = yield* projectBotContext({
        threadId: mentionThreadId,
        messageId: secondMentionMsgId,
        projectionStore,
        projects,
      });
      assert.deepStrictEqual(mentionFollowUpCtx.attachments, [attachment]);
      assert.deepStrictEqual(mentionFollowUpCtx.context.recentMessages, [
        { role: "user", text: "@Daisy 梳理问题特点" },
        { role: "assistant", text: "[Daisy]: 核心集中在营销与主数据" },
      ]);
    }),
);

it.effect(
  "persists settledUsage on failed dispatches, archives it on retry, and clears it from the new attempt",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "mxcode-bot-usage-" });
      const baseDir = path.join(rootDir, "bots-home");
      const botsRoot = path.join(baseDir, "bots");
      yield* fs.makeDirectory(botsRoot, { recursive: true });

      const layer = BotService.layer.pipe(
        Layer.provide(botTestSqlLayer),
        Layer.provide(
          ServerConfig.layerTest(baseDir, baseDir).pipe(Layer.provide(NodeServices.layer)),
        ),
        Layer.provide(NodeServices.layer),
        Layer.provide(NodeCrypto.layer),
      );

      yield* Effect.gen(function* () {
        const service = yield* BotService;
        const { bot } = yield* service.upsert({
          name: "Ethan",
          soul: "Engineer",
          primaryModel: "claude-sonnet-4-5",
        });

        let attempt = 0;
        const attemptOneUsage = {
          uncachedInputTokens: 1_000,
          cachedInputTokens: 500,
          cacheCreationTokens: 0,
          outputTokens: 300,
          reasoningTokens: 50,
          totalTokens: 1_800,
          model: "claude-sonnet-4-5",
          costUsd: 0.015,
          costSource: "modelPriced" as const,
          costBasis: "publicRates" as const,
        };
        const attemptTwoUsage = {
          uncachedInputTokens: 2_000,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 400,
          reasoningTokens: 0,
          totalTokens: 2_400,
          model: "claude-sonnet-4-5",
          costUsd: 0.02,
          costSource: "modelPriced" as const,
          costBasis: "publicRates" as const,
        };

        const secondDone = yield* Deferred.make<void>();
        yield* service.registerTurnExecutor((input) =>
          Effect.gen(function* () {
            if (input.dispatch === undefined) return { status: "completed", text: "ok" };
            attempt += 1;
            if (attempt === 1) {
              return {
                status: "failed",
                text: "partial failure",
                failureReason: "provider_error",
                errorMessage: "boom",
                settledUsage: attemptOneUsage,
              };
            }
            yield* Deferred.await(secondDone);
            return {
              status: "completed",
              text: "recovered",
              settledUsage: attemptTwoUsage,
            };
          }),
        );

        const [failedCard] = yield* service.dispatch({
          context: makeBotContextPack({
            source: {
              kind: "project",
              projectId: ProjectId.make("proj_usage"),
              threadId: ThreadId.make("thread_usage"),
              messageId: MessageId.make("msg_usage"),
            },
            title: "Usage",
            messages: [],
          }),
          request: "Check usage",
          origin: "mention",
          botIds: [bot.id],
          sender: "Owner",
        });
        assert.strictEqual(failedCard?.status, "failed");
        assert.deepStrictEqual(failedCard?.settledUsage, attemptOneUsage);

        const retryRes = yield* service.dispatchAction({ id: failedCard!.id, action: "retry" });
        assert.isTrue(retryRes.accepted);
        const runningRetry = (yield* service.list).dispatches?.find((c) => c.id === failedCard!.id);
        assert.isUndefined(runningRetry?.settledUsage);
        assert.deepStrictEqual(runningRetry?.previousAttempts?.[0]?.settledUsage, attemptOneUsage);

        yield* Deferred.succeed(secondDone, undefined);
        const settledOption = yield* service.subscribeList().pipe(
          Stream.filter(
            (list) =>
              list.dispatches?.some(
                (card) => card.id === failedCard!.id && card.status === "completed",
              ) === true,
          ),
          Stream.runHead,
        );
        assert.strictEqual(settledOption._tag, "Some");
        if (settledOption._tag !== "Some") return;
        const doneCard = settledOption.value.dispatches?.find((c) => c.id === failedCard!.id);
        assert.strictEqual(doneCard?.status, "completed");
        assert.deepStrictEqual(doneCard?.settledUsage, attemptTwoUsage);
        assert.deepStrictEqual(doneCard?.previousAttempts?.[0]?.settledUsage, attemptOneUsage);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
