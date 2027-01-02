import type {
  BotChatMessage,
  BotDispatchRequest,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  RunId,
  SettledTurnUsage,
} from "@t3tools/contracts";
import { settledUsageFromTurnTokenUsage, sumSettledTurnUsages } from "@t3tools/shared/turnUsage";

const TERMINAL_RUN_STATUSES = new Set<OrchestrationV2Run["status"]>([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);

function settledUsageForProviderTurn(
  turn: OrchestrationV2ProviderTurn,
): SettledTurnUsage | undefined {
  if (turn.settledUsage !== undefined) return turn.settledUsage;
  return settledUsageFromTurnTokenUsage(turn.turnTokenUsage, turn.model);
}

/**
 * Maps each terminal run in a thread projection to its aggregated settled usage.
 * Running/streaming turns are intentionally excluded so mid-stream numbers never flash.
 */
export function resolveTurnUsageByRunId(
  providerTurns: ReadonlyArray<OrchestrationV2ProviderTurn>,
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status" | "activeAttemptId">>,
): ReadonlyMap<RunId, SettledTurnUsage> {
  const result = new Map<RunId, SettledTurnUsage>();
  if (providerTurns.length === 0 || runs.length === 0) return result;

  const terminalAttemptToRunId = new Map<string, RunId>();
  const terminalRunIds = new Set<RunId>();
  for (const run of runs) {
    if (!TERMINAL_RUN_STATUSES.has(run.status)) continue;
    terminalRunIds.add(run.id);
    if (run.activeAttemptId !== null) {
      terminalAttemptToRunId.set(run.activeAttemptId, run.id);
    }
  }
  if (terminalRunIds.size === 0) return result;

  const usagesByRunId = new Map<RunId, SettledTurnUsage[]>();
  for (const turn of providerTurns) {
    if (turn.runAttemptId === null) continue;
    const runId = terminalAttemptToRunId.get(turn.runAttemptId);
    if (runId === undefined) continue;
    const usage = settledUsageForProviderTurn(turn);
    if (usage === undefined) continue;
    const bucket = usagesByRunId.get(runId);
    if (bucket === undefined) {
      usagesByRunId.set(runId, [usage]);
    } else {
      bucket.push(usage);
    }
  }

  for (const [runId, usages] of usagesByRunId) {
    const aggregated = sumSettledTurnUsages(usages);
    if (aggregated !== null) {
      result.set(runId, aggregated.usage);
    }
  }
  return result;
}

export interface SessionTurnUsageSummary {
  readonly usage: SettledTurnUsage;
  readonly reportedTurns: number;
  readonly totalTerminalTurns: number;
  readonly unreportedTurns: number;
  readonly pricedTurns: number;
  readonly unpricedTurns: number;
  readonly models: readonly string[];
}

/**
 * Computes cumulative settled usage across terminal runs in a project thread.
 * Isolated to the supplied projection's `runs` and `providerTurns`.
 */
export function resolveSessionTurnUsage(
  providerTurns: ReadonlyArray<OrchestrationV2ProviderTurn>,
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status" | "activeAttemptId">>,
): SessionTurnUsageSummary | null {
  const terminalRuns = runs.filter((run) => TERMINAL_RUN_STATUSES.has(run.status));
  if (terminalRuns.length === 0) return null;

  const byRunId = resolveTurnUsageByRunId(providerTurns, terminalRuns);
  if (byRunId.size === 0) return null;

  const perRunEntries = terminalRuns.map((run) => byRunId.get(run.id));
  const aggregated = sumSettledTurnUsages(perRunEntries);
  if (aggregated === null) return null;

  return {
    usage: aggregated.usage,
    reportedTurns: aggregated.reportedCount,
    totalTerminalTurns: terminalRuns.length,
    unreportedTurns: aggregated.unreportedCount,
    pricedTurns: aggregated.pricedCount,
    unpricedTurns: aggregated.unpricedCount,
    models: aggregated.models,
  };
}

/**
 * Computes cumulative settled usage for a Bot direct chat session.
 * Only terminal bot replies count; running replies are excluded.
 */
export function resolveBotSessionUsage(
  messages: ReadonlyArray<Pick<BotChatMessage, "role" | "status" | "settledUsage">>,
): SessionTurnUsageSummary | null {
  const terminalReplies = messages.filter((msg) => msg.role === "bot" && msg.status !== "running");
  if (terminalReplies.length === 0) return null;

  const aggregated = sumSettledTurnUsages(terminalReplies.map((msg) => msg.settledUsage));
  if (aggregated === null) return null;

  return {
    usage: aggregated.usage,
    reportedTurns: aggregated.reportedCount,
    totalTerminalTurns: terminalReplies.length,
    unreportedTurns: aggregated.unreportedCount,
    pricedTurns: aggregated.pricedCount,
    unpricedTurns: aggregated.unpricedCount,
    models: aggregated.models,
  };
}

/**
 * Computes cumulative settled usage for a list of settled Bot collaboration/dispatch cards.
 */
export function resolveBotCollaborationUsage(
  cards: ReadonlyArray<Pick<BotDispatchRequest, "status" | "settledUsage">>,
): SessionTurnUsageSummary | null {
  const terminalCards = cards.filter(
    (card) =>
      card.status === "completed" || card.status === "failed" || card.status === "cancelled",
  );
  if (terminalCards.length === 0) return null;

  const aggregated = sumSettledTurnUsages(terminalCards.map((card) => card.settledUsage));
  if (aggregated === null) return null;

  return {
    usage: aggregated.usage,
    reportedTurns: aggregated.reportedCount,
    totalTerminalTurns: terminalCards.length,
    unreportedTurns: aggregated.unreportedCount,
    pricedTurns: aggregated.pricedCount,
    unpricedTurns: aggregated.unpricedCount,
    models: aggregated.models,
  };
}
