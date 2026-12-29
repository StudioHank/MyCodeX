import {
  BotId,
  BotSessionId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotListResult,
  type BotRecord,
  type BotSession,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  cleanDispatchNotificationSummary,
  createBotNotificationGate,
  isBotDirectViewActive,
  isBotDispatchViewActive,
  readActiveNotificationView,
  resolveBotDispatchClickTarget,
  resolveBotMainSessionId,
  shouldNotifyDispatchSettlement,
  type BotNotificationEvent,
} from "./BotNotificationCoordinator.logic";

const ENV = EnvironmentId.make("env-1");
const BOT_A = BotId.make("bot-a");
const BOT_B = BotId.make("bot-b");
const SESS_MAIN = BotSessionId.make("sess-main");
const SESS_SIDE = BotSessionId.make("sess-side");
const PROJECT = ProjectId.make("proj-1");
const THREAD_1 = ThreadId.make("thread-1");
const MSG_1 = MessageId.make("msg-1");
const NOW = IsoDateTime.make("2026-12-29T06:00:00.000Z");
const LATER = IsoDateTime.make("2026-12-29T06:01:00.000Z");
const SHELL_NOW = DateTime.makeUnsafe("2026-12-29T06:00:00.000Z");

function makeMessage(overrides: Partial<BotChatMessage> = {}): BotChatMessage {
  return {
    id: "m-1",
    role: "bot",
    sender: "Ethan",
    text: "Working...",
    createdAt: NOW,
    status: "running",
    ...overrides,
  };
}

function makeSession(overrides: Partial<BotSession> = {}): BotSession {
  return {
    id: SESS_MAIN,
    title: "Main session",
    messages: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeBot(overrides: Partial<BotRecord> = {}): BotRecord {
  return {
    id: BOT_A,
    name: "Ethan",
    avatarColor: "#3b82f6",
    soul: "Engineer",
    primaryModel: "codex:gpt-5",
    paused: false,
    workspaceDir: "/tmp/ethan",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    sessions: [makeSession()],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeDispatch(overrides: Partial<BotDispatchRequest> = {}): BotDispatchRequest {
  return {
    id: "disp-1",
    source: { kind: "project", projectId: PROJECT, threadId: THREAD_1, messageId: MSG_1 },
    botId: BOT_A,
    botName: "Ethan",
    mode: "handoff",
    origin: "mention",
    summary: "Fix notification wiring",
    status: "running",
    depth: 1,
    callChain: [BOT_A],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeThreadShell(
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id: THREAD_1,
    projectId: PROJECT,
    title: "Project thread",
    archivedAt: null,
    deletedAt: null,
    createdAt: SHELL_NOW,
    updatedAt: SHELL_NOW,
    ...overrides,
  } as unknown as OrchestrationV2ThreadShell;
}

function makeGate() {
  const events: BotNotificationEvent[] = [];
  const notify = vi.fn((event: BotNotificationEvent) => {
    events.push(event);
  });
  const gate = createBotNotificationGate(ENV, {
    defaultSessionTitle: () => "Main chat",
    notify,
  });
  return { gate, notify, events };
}

describe("shouldNotifyDispatchSettlement", () => {
  it("notifies top-level mentions and top-level tool dispatches without wakeOnSettle", () => {
    expect(shouldNotifyDispatchSettlement(makeDispatch({ origin: "mention", depth: 1 }))).toBe(
      true,
    );
    expect(
      shouldNotifyDispatchSettlement(
        makeDispatch({ origin: "tool", depth: 1, wakeOnSettle: undefined }),
      ),
    ).toBe(true);
    expect(
      shouldNotifyDispatchSettlement(
        makeDispatch({ origin: "tool", depth: 1, wakeOnSettle: false }),
      ),
    ).toBe(true);
  });

  it("suppresses wakeOnSettle tool dispatches, deeper re-dispatches, and archived dispatches", () => {
    expect(
      shouldNotifyDispatchSettlement(
        makeDispatch({ origin: "tool", depth: 1, wakeOnSettle: true }),
      ),
    ).toBe(false);
    expect(
      shouldNotifyDispatchSettlement(
        makeDispatch({ origin: "tool", depth: 2, parentId: "disp-parent" }),
      ),
    ).toBe(false);
    expect(shouldNotifyDispatchSettlement(makeDispatch({ origin: "mention", depth: 2 }))).toBe(
      false,
    );
    expect(shouldNotifyDispatchSettlement(makeDispatch({ archivedAt: LATER }))).toBe(false);
  });
});

describe("createBotNotificationGate", () => {
  it("silently seeds historical completed, failed, needs_confirmation, and input items on initial snapshot", () => {
    const { gate, events } = makeGate();
    const initial: BotListResult = {
      bots: [
        makeBot({
          sessions: [
            makeSession({
              messages: [
                makeMessage({ id: "m-done", status: "completed", completedAt: NOW }),
                makeMessage({ id: "m-fail", status: "failed", completedAt: NOW }),
                makeMessage({
                  id: "m-wait",
                  status: "running",
                  pendingUserInputs: [
                    {
                      requestId: RuntimeRequestId.make("req-old"),
                      createdAt: NOW,
                      questions: [],
                      responseCapability: "live",
                      dismissible: true,
                    },
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
      dispatches: [
        makeDispatch({ id: "d-done", status: "completed" }),
        makeDispatch({ id: "d-confirm", status: "needs_confirmation" }),
      ],
    };
    gate.observe(initial);
    expect(events).toEqual([]);
  });

  it("notifies direct main and side session completion, failure, and input once each while suppressing interrupted, archived, and dispatch messages", () => {
    const { gate, events } = makeGate();
    gate.observe({
      bots: [
        makeBot({
          sessions: [
            makeSession({ id: SESS_MAIN, title: "Main" }),
            makeSession({ id: SESS_SIDE, title: "Side" }),
            makeSession({ id: BotSessionId.make("sess-arch"), title: "Archived", archivedAt: NOW }),
          ],
        }),
      ],
    });

    gate.observe({
      bots: [
        makeBot({
          sessions: [
            makeSession({
              id: SESS_MAIN,
              title: "Main",
              messages: [
                makeMessage({ id: "m-1", status: "running" }),
                makeMessage({ id: "m-dispatch", dispatchId: "d-1", status: "completed" }),
              ],
            }),
            makeSession({
              id: SESS_SIDE,
              title: "Side",
              messages: [
                makeMessage({
                  id: "m-2",
                  status: "running",
                  pendingUserInputs: [
                    {
                      requestId: RuntimeRequestId.make("req-1"),
                      createdAt: NOW,
                      questions: [],
                      responseCapability: "live",
                      dismissible: true,
                    },
                  ],
                }),
              ],
            }),
            makeSession({
              id: BotSessionId.make("sess-arch"),
              title: "Archived",
              archivedAt: NOW,
              messages: [makeMessage({ id: "m-arch", status: "completed" })],
            }),
          ],
        }),
      ],
    });

    expect(events.map((e) => [e.kind, e.status, e.soundKind])).toEqual([
      ["direct", "input", "input"],
    ]);

    // Repeat the same input requestId and complete m-1 + interrupt m-3 + fail m-4.
    const nextSnapshot: BotListResult = {
      bots: [
        makeBot({
          sessions: [
            makeSession({
              id: SESS_MAIN,
              title: "Main",
              messages: [
                makeMessage({ id: "m-1", status: "completed", completedAt: LATER }),
                makeMessage({ id: "m-3", status: "interrupted", completedAt: LATER }),
                makeMessage({ id: "m-4", status: "failed", completedAt: LATER }),
              ],
            }),
            makeSession({
              id: SESS_SIDE,
              title: "Side",
              messages: [
                makeMessage({
                  id: "m-2",
                  status: "running",
                  pendingUserInputs: [
                    {
                      requestId: RuntimeRequestId.make("req-1"),
                      createdAt: NOW,
                      questions: [],
                      responseCapability: "live",
                      dismissible: true,
                    },
                    {
                      requestId: RuntimeRequestId.make("req-2"),
                      createdAt: LATER,
                      questions: [],
                      responseCapability: "live",
                      dismissible: true,
                    },
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    };
    gate.observe(nextSnapshot);
    gate.observe(nextSnapshot);

    expect(
      events.map((e) =>
        e.kind === "direct" ? [e.sessionId, e.messageId, e.status, e.requestId ?? null] : [],
      ),
    ).toEqual([
      [SESS_SIDE, "m-2", "input", "req-1"],
      [SESS_MAIN, "m-1", "completed", null],
      [SESS_MAIN, "m-4", "failed", null],
      [SESS_SIDE, "m-2", "input", "req-2"],
    ]);
  });

  it("handles wakeOnSettle, nested depth, cancellation, blocking input/confirmation, and retries for dispatches", () => {
    const { gate, events } = makeGate();
    gate.observe({ bots: [makeBot()], dispatches: [] });

    // Running dispatches: direct mention, wakeOnSettle tool, nested tool, and cancelled.
    gate.observe({
      bots: [makeBot()],
      dispatches: [
        makeDispatch({ id: "d-mention", origin: "mention", status: "running" }),
        makeDispatch({ id: "d-tool-direct", origin: "tool", status: "running" }),
        makeDispatch({
          id: "d-wake",
          origin: "tool",
          wakeOnSettle: true,
          status: "running",
          pendingUserInputs: [
            {
              requestId: RuntimeRequestId.make("req-wake"),
              createdAt: NOW,
              questions: [],
              responseCapability: "live",
              dismissible: true,
            },
          ],
        }),
        makeDispatch({
          id: "d-nested",
          origin: "tool",
          parentId: "d-tool-direct",
          depth: 2,
          status: "needs_confirmation",
        }),
        makeDispatch({ id: "d-cancel", origin: "mention", status: "running" }),
      ],
    });

    // Both blocking prompts fire even though d-wake has wakeOnSettle and d-nested has depth 2.
    expect(
      events.map((e) => (e.kind === "collaboration" ? [e.dispatch.id, e.status] : [])),
    ).toEqual([
      ["d-wake", "input"],
      ["d-nested", "needs_confirmation"],
    ]);

    // Settle all dispatches.
    gate.observe({
      bots: [makeBot()],
      dispatches: [
        makeDispatch({ id: "d-mention", origin: "mention", status: "completed", updatedAt: LATER }),
        makeDispatch({ id: "d-tool-direct", origin: "tool", status: "failed", updatedAt: LATER }),
        makeDispatch({
          id: "d-wake",
          origin: "tool",
          wakeOnSettle: true,
          status: "completed",
          updatedAt: LATER,
        }),
        makeDispatch({
          id: "d-nested",
          origin: "tool",
          parentId: "d-tool-direct",
          depth: 2,
          status: "completed",
          updatedAt: LATER,
        }),
        makeDispatch({ id: "d-cancel", origin: "mention", status: "cancelled", updatedAt: LATER }),
      ],
    });

    expect(
      events.map((e) => (e.kind === "collaboration" ? [e.dispatch.id, e.status] : [])),
    ).toEqual([
      ["d-wake", "input"],
      ["d-nested", "needs_confirmation"],
      ["d-mention", "completed"],
      ["d-tool-direct", "failed"],
    ]);

    // Retrying d-tool-direct notifies again when the new attempt finishes (even with same updatedAt via previousAttempts).
    gate.observe({
      bots: [makeBot()],
      dispatches: [
        makeDispatch({
          id: "d-tool-direct",
          origin: "tool",
          status: "running",
          previousAttempts: [{ status: "failed", settledAt: LATER }],
          updatedAt: LATER,
        }),
      ],
    });
    gate.observe({
      bots: [makeBot()],
      dispatches: [
        makeDispatch({
          id: "d-tool-direct",
          origin: "tool",
          status: "completed",
          previousAttempts: [{ status: "failed", settledAt: LATER }],
          updatedAt: LATER,
        }),
      ],
    });
    expect(
      events.map((e) => (e.kind === "collaboration" ? [e.dispatch.id, e.status] : [])),
    ).toEqual([
      ["d-wake", "input"],
      ["d-nested", "needs_confirmation"],
      ["d-mention", "completed"],
      ["d-tool-direct", "failed"],
      ["d-tool-direct", "completed"],
    ]);
  });

  it("across reconnect, notifies previously running transitions once and skips unseen already-settled history", () => {
    const { gate, events } = makeGate();
    gate.observe({
      bots: [
        makeBot({
          sessions: [
            makeSession({
              messages: [makeMessage({ id: "m-running", status: "running" })],
            }),
          ],
        }),
      ],
    });

    gate.setReconnecting();
    gate.observe({
      bots: [
        makeBot({
          sessions: [
            makeSession({
              messages: [
                makeMessage({ id: "m-running", status: "completed", completedAt: LATER }),
                makeMessage({ id: "m-history", status: "completed", completedAt: LATER }),
              ],
            }),
          ],
        }),
      ],
    });

    expect(events.map((e) => (e.kind === "direct" ? e.messageId : e.dispatch.id))).toEqual([
      "m-running",
    ]);
  });

  it("supports legacy bots without sessions array", () => {
    const { gate, events } = makeGate();
    const legacyBase = { ...makeBot(), sessions: undefined };
    gate.observe({ bots: [{ ...legacyBase, messages: [] }] });
    gate.observe({
      bots: [
        {
          ...legacyBase,
          messages: [
            makeMessage({ id: "m-legacy", status: "completed", completedAt: LATER }),
            makeMessage({ id: "m-legacy-disp", dispatchId: "d-1", status: "completed" }),
          ],
        },
      ],
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.kind === "direct" && events[0].sessionId).toBe(`sess_default_${BOT_A}`);
  });
});

describe("active view matching and navigation", () => {
  it("resolves main session with equal-timestamp tie-breaking matching server prepend order", () => {
    const newerPrepended = makeSession({ id: SESS_SIDE, createdAt: NOW });
    const olderAppended = makeSession({ id: SESS_MAIN, createdAt: NOW });
    const bot = makeBot({ sessions: [newerPrepended, olderAppended] });
    expect(resolveBotMainSessionId(bot)).toBe(SESS_MAIN);
  });

  it("matches direct main/side sessions and omitted environmentId/sessionId", () => {
    const bot = makeBot({
      sessions: [
        makeSession({ id: SESS_MAIN, createdAt: NOW }),
        makeSession({ id: SESS_SIDE, createdAt: LATER }),
      ],
    });
    const ctx = { primaryEnvironmentId: ENV, bots: [bot] };
    const defaultMainView = readActiveNotificationView({
      state: { matches: [{ params: { botId: BOT_A }, search: {} }] },
    });
    expect(
      isBotDirectViewActive(
        defaultMainView,
        { environmentId: ENV, botId: BOT_A, sessionId: SESS_MAIN },
        ctx,
      ),
    ).toBe(true);
    expect(
      isBotDirectViewActive(
        defaultMainView,
        { environmentId: ENV, botId: BOT_A, sessionId: SESS_SIDE },
        ctx,
      ),
    ).toBe(false);
  });

  it("matches collaboration view and source conversation, and falls back to collaboration view when source is archived or missing", () => {
    const sourceBot = makeBot({
      id: BOT_B,
      name: "Alam",
      sessions: [makeSession({ id: SESS_MAIN }), makeSession({ id: SESS_SIDE, archivedAt: LATER })],
    });
    const targetBot = makeBot({ id: BOT_A, name: "Ethan" });
    const ctx = { primaryEnvironmentId: ENV, bots: [sourceBot, targetBot] };

    const projectDispatch = makeDispatch({
      source: { kind: "project", projectId: PROJECT, threadId: THREAD_1, messageId: MSG_1 },
    });
    expect(
      isBotDispatchViewActive(
        { kind: "thread", environmentId: ENV, threadId: THREAD_1 },
        ENV,
        projectDispatch,
        ctx,
      ),
    ).toBe(true);

    expect(
      resolveBotDispatchClickTarget(ENV, projectDispatch, {
        bots: [sourceBot, targetBot],
        threads: new Map([[THREAD_1, makeThreadShell()]]),
        defaultSessionTitle: "Main",
      }),
    ).toEqual({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENV, threadId: THREAD_1 },
    });

    expect(
      resolveBotDispatchClickTarget(ENV, projectDispatch, {
        bots: [sourceBot, targetBot],
        threads: new Map([[THREAD_1, makeThreadShell({ archivedAt: SHELL_NOW })]]),
        defaultSessionTitle: "Main",
      }),
    ).toMatchObject({
      to: "/bots/$botId",
      params: { botId: BOT_A },
      search: { environmentId: ENV },
    });

    const botDispatchActive = makeDispatch({
      source: { kind: "bot", botId: BOT_B, sessionId: SESS_MAIN, messageId: "bm-1" },
    });
    expect(
      resolveBotDispatchClickTarget(ENV, botDispatchActive, {
        bots: [sourceBot, targetBot],
        threads: new Map(),
        defaultSessionTitle: "Main",
      }),
    ).toEqual({
      to: "/bots/$botId",
      params: { botId: BOT_B },
      search: { environmentId: ENV, sessionId: SESS_MAIN },
    });

    const botDispatchArchived = makeDispatch({
      source: { kind: "bot", botId: BOT_B, sessionId: SESS_SIDE, messageId: "bm-2" },
    });
    expect(
      resolveBotDispatchClickTarget(ENV, botDispatchArchived, {
        bots: [sourceBot, targetBot],
        threads: new Map(),
        defaultSessionTitle: "Main",
      }),
    ).toMatchObject({
      to: "/bots/$botId",
      params: { botId: BOT_A },
      search: { environmentId: ENV },
    });
  });

  it("cleans leading @mentions and markdown prefixes from dispatch summaries", () => {
    expect(
      cleanDispatchNotificationSummary(
        makeDispatch({ summary: "@Ethan **Fix** `toast` bug\nsecond line" }),
      ),
    ).toBe("Fix toast bug");
  });
});
