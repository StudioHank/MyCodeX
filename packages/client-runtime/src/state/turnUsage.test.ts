import { describe, expect, it } from "vite-plus/test";
import {
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  type OrchestrationV2ProviderTurn,
  type SettledTurnUsage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import {
  resolveBotCollaborationUsage,
  resolveBotSessionUsage,
  resolveSessionTurnUsage,
  resolveTurnUsageByRunId,
} from "./turnUsage.ts";

const makeUsage = (overrides: Partial<SettledTurnUsage> = {}): SettledTurnUsage => ({
  uncachedInputTokens: 1_000,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 500,
  reasoningTokens: 0,
  totalTokens: 1_500,
  model: "claude-sonnet-4-5",
  costUsd: 0.02,
  costSource: "modelPriced",
  costBasis: "publicRates",
  ...overrides,
});

const makeProviderTurn = (
  id: string,
  runAttemptId: string,
  status: OrchestrationV2ProviderTurn["status"],
  settledUsage?: SettledTurnUsage,
): OrchestrationV2ProviderTurn => ({
  id: ProviderTurnId.make(id),
  providerThreadId: ProviderThreadId.make("pt_1"),
  nodeId: NodeId.make("node_1"),
  runAttemptId: RunAttemptId.make(runAttemptId),
  nativeTurnRef: null,
  ordinal: 1,
  status,
  startedAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
  completedAt: status === "running" ? null : DateTime.makeUnsafe("2026-12-01T00:00:05.000Z"),
  ...(settledUsage === undefined ? {} : { settledUsage }),
});

describe("client-runtime turnUsage selectors", () => {
  it("excludes running runs and aggregates multi-turn terminal runs strictly by runId", () => {
    const runs = [
      {
        id: RunId.make("run_1"),
        status: "completed" as const,
        activeAttemptId: RunAttemptId.make("att_1"),
      },
      {
        id: RunId.make("run_2"),
        status: "running" as const,
        activeAttemptId: RunAttemptId.make("att_2"),
      },
      {
        id: RunId.make("run_3"),
        status: "failed" as const,
        activeAttemptId: RunAttemptId.make("att_3"),
      },
    ];
    const providerTurns = [
      makeProviderTurn(
        "t1",
        "att_1",
        "completed",
        makeUsage({ totalTokens: 1_500, costUsd: 0.02 }),
      ),
      makeProviderTurn(
        "t2",
        "att_1",
        "completed",
        makeUsage({ totalTokens: 2_500, costUsd: 0.03 }),
      ),
      makeProviderTurn("t3", "att_2", "running", makeUsage({ totalTokens: 9_999, costUsd: 0.99 })),
    ];

    const byRun = resolveTurnUsageByRunId(providerTurns, runs);
    expect(byRun.get(RunId.make("run_1"))?.totalTokens).toBe(4_000);
    expect(byRun.get(RunId.make("run_1"))?.costUsd).toBeCloseTo(0.05, 6);
    expect(byRun.has(RunId.make("run_2"))).toBe(false);
    expect(byRun.has(RunId.make("run_3"))).toBe(false);

    const session = resolveSessionTurnUsage(providerTurns, runs);
    expect(session?.usage.totalTokens).toBe(4_000);
    expect(session?.reportedTurns).toBe(1);
    expect(session?.totalTerminalTurns).toBe(2);
    expect(session?.unreportedTurns).toBe(1);
  });

  it("sums bot direct session and collaboration usage while ignoring running entries", () => {
    const direct = resolveBotSessionUsage([
      { role: "user", settledUsage: makeUsage({ totalTokens: 9_000 }) },
      {
        role: "bot",
        status: "completed",
        settledUsage: makeUsage({ totalTokens: 1_200, costUsd: 0.01 }),
      },
      {
        role: "bot",
        status: "running",
        settledUsage: makeUsage({ totalTokens: 5_000, costUsd: 0.5 }),
      },
      { role: "bot", status: "interrupted" },
    ]);
    expect(direct?.usage.totalTokens).toBe(1_200);
    expect(direct?.reportedTurns).toBe(1);
    expect(direct?.unreportedTurns).toBe(1);

    const collab = resolveBotCollaborationUsage([
      { status: "completed", settledUsage: makeUsage({ totalTokens: 2_000, costUsd: 0.02 }) },
      { status: "cancelled", settledUsage: makeUsage({ totalTokens: 800, costUsd: 0.01 }) },
      { status: "running", settledUsage: makeUsage({ totalTokens: 4_000, costUsd: 0.4 }) },
    ]);
    expect(collab?.usage.totalTokens).toBe(2_800);
    expect(collab?.reportedTurns).toBe(2);
    expect(collab?.unreportedTurns).toBe(0);
  });
});
