import type { SettledTurnUsage, TurnTokenUsage, UsageCostBasis } from "@t3tools/contracts";

function nonNegativeInt(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

/**
 * Extracts raw token counters from a provider `TurnTokenUsage` without estimating missing values
 * or inventing costs. Local commands and unavailable reports return `undefined`.
 */
export function settledUsageFromTurnTokenUsage(
  turnTokenUsage: TurnTokenUsage | undefined,
  fallbackModel?: string,
): SettledTurnUsage | undefined {
  if (turnTokenUsage === undefined) return undefined;
  if (turnTokenUsage.usageStatus === "unavailable") return undefined;
  if (turnTokenUsage.localCommand === true) return undefined;
  if (turnTokenUsage.inputTokens === undefined && turnTokenUsage.outputTokens === undefined) {
    return undefined;
  }

  const cachedInputTokens = nonNegativeInt(turnTokenUsage.cachedInputTokens);
  const cacheCreationTokens = nonNegativeInt(turnTokenUsage.cacheCreationTokens);
  const rawInputTokens = nonNegativeInt(turnTokenUsage.inputTokens);
  // TurnTokenUsage.inputTokens already includes cache read/write tokens.
  const uncachedInputTokens = Math.max(0, rawInputTokens - cachedInputTokens - cacheCreationTokens);
  const outputTokens = nonNegativeInt(turnTokenUsage.outputTokens);
  const reasoningTokens = Math.min(outputTokens, nonNegativeInt(turnTokenUsage.reasoningTokens));
  const totalTokens = uncachedInputTokens + cachedInputTokens + cacheCreationTokens + outputTokens;
  if (totalTokens <= 0) return undefined;

  const reportedModel = turnTokenUsage.models?.[0]?.trim() || fallbackModel?.trim() || undefined;
  return {
    uncachedInputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens,
    totalTokens,
    ...(reportedModel ? { model: reportedModel } : {}),
    costSource: "unpriced",
    costBasis: "unpriced",
    ...(turnTokenUsage.usageStatus === "partial" ? { usageStatus: "partial" as const } : {}),
    ...(turnTokenUsage.hasSubagents ? { hasSubagents: true } : {}),
  };
}

export interface AggregatedSettledTurnUsage {
  readonly usage: SettledTurnUsage;
  readonly reportedCount: number;
  readonly unreportedCount: number;
  readonly pricedCount: number;
  readonly unpricedCount: number;
  readonly models: readonly string[];
}

export function sumSettledTurnUsages(
  entries: ReadonlyArray<SettledTurnUsage | undefined>,
): AggregatedSettledTurnUsage | null {
  let uncachedInputTokens = 0;
  let cachedInputTokens = 0;
  let cacheCreationTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let reportedCount = 0;
  let unreportedCount = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  let costUsdSum = 0;
  let hasPartial = false;
  let hasSubagents = false;
  const bases = new Set<UsageCostBasis>();
  const models: string[] = [];
  const seenModels = new Set<string>();

  for (const entry of entries) {
    if (entry === undefined) {
      unreportedCount += 1;
      continue;
    }
    if (entry.totalTokens <= 0) {
      unreportedCount += 1;
      continue;
    }
    reportedCount += 1;
    uncachedInputTokens += nonNegativeInt(entry.uncachedInputTokens);
    cachedInputTokens += nonNegativeInt(entry.cachedInputTokens);
    cacheCreationTokens += nonNegativeInt(entry.cacheCreationTokens);
    outputTokens += nonNegativeInt(entry.outputTokens);
    reasoningTokens += nonNegativeInt(entry.reasoningTokens);
    totalTokens += nonNegativeInt(entry.totalTokens);
    if (entry.usageStatus === "partial") hasPartial = true;
    if (entry.hasSubagents) hasSubagents = true;

    const trimmedModel = entry.model?.trim();
    if (trimmedModel && !seenModels.has(trimmedModel)) {
      seenModels.add(trimmedModel);
      models.push(trimmedModel);
    }

    if (
      entry.costSource !== "unpriced" &&
      entry.costUsd !== undefined &&
      Number.isFinite(entry.costUsd)
    ) {
      pricedCount += 1;
      costUsdSum += entry.costUsd;
      bases.add(entry.costBasis);
    } else {
      unpricedCount += 1;
    }
  }

  if (reportedCount === 0 || totalTokens <= 0) return null;

  const costBasis: UsageCostBasis =
    pricedCount === 0
      ? "unpriced"
      : bases.size === 1
        ? ([...bases][0] ?? "unpriced")
        : "publicRates";
  const costSource =
    pricedCount === 0
      ? "unpriced"
      : costBasis === "providerReported"
        ? "providerReported"
        : "modelPriced";
  const singleModel = models.length === 1 ? models[0] : undefined;

  return {
    usage: {
      uncachedInputTokens,
      cachedInputTokens,
      cacheCreationTokens,
      outputTokens,
      reasoningTokens,
      totalTokens,
      ...(singleModel ? { model: singleModel } : {}),
      ...(pricedCount > 0 ? { costUsd: costUsdSum } : {}),
      costSource,
      costBasis,
      ...(hasPartial ? { usageStatus: "partial" as const } : {}),
      ...(hasSubagents ? { hasSubagents: true } : {}),
    },
    reportedCount,
    unreportedCount,
    pricedCount,
    unpricedCount,
    models,
  };
}

function stripTrailingZero(text: string): string {
  return text.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

/**
 * Formats a token count compactly for inline metadata (`1.2万` in Chinese, `12.5k` in English).
 */
export function formatCompactTurnTokens(value: number, locale = "en"): string {
  const rounded = Math.max(0, Math.round(value));
  const lower = locale.toLowerCase();
  if (lower.startsWith("zh")) {
    if (rounded < 10_000) return rounded.toLocaleString(locale);
    if (rounded < 100_000_000) {
      const wan = rounded / 10_000;
      return `${stripTrailingZero(wan.toFixed(wan >= 100 ? 0 : 1))}万`;
    }
    const yi = rounded / 100_000_000;
    return `${stripTrailingZero(yi.toFixed(1))}亿`;
  }
  if (rounded < 1_000) return `${rounded}`;
  if (rounded < 1_000_000) {
    const k = rounded / 1_000;
    return `${stripTrailingZero(k.toFixed(k >= 100 ? 0 : 1))}k`;
  }
  const m = rounded / 1_000_000;
  return `${stripTrailingZero(m.toFixed(m >= 100 ? 0 : 1))}M`;
}

/**
 * Formats an estimated USD figure. Returns `null` when unpriced so `$0` is never shown erroneously.
 */
export function formatEstimatedTurnUsd(
  costUsd: number | undefined,
  costSource: SettledTurnUsage["costSource"],
): string | null {
  if (costSource === "unpriced" || costUsd === undefined || !Number.isFinite(costUsd)) {
    return null;
  }
  if (costUsd > 0 && costUsd < 0.01) return "< $0.01";
  return `$${costUsd.toFixed(2)}`;
}
