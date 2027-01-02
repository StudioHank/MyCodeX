import { describe, expect, it } from "vite-plus/test";
import type { SettledTurnUsage, TurnTokenUsage } from "@t3tools/contracts";
import {
  formatCompactTurnTokens,
  formatEstimatedTurnUsd,
  settledUsageFromTurnTokenUsage,
  sumSettledTurnUsages,
} from "./turnUsage.ts";

describe("turnUsage helpers", () => {
  it("extracts uncached input without double-counting cache or reasoning tokens", () => {
    const raw: TurnTokenUsage = {
      usageScope: "main_agent",
      usageStatus: "complete",
      inputTokens: 10_000,
      cachedInputTokens: 6_000,
      cacheCreationTokens: 1_500,
      outputTokens: 2_000,
      reasoningTokens: 800,
      hasSubagents: false,
      models: ["claude-sonnet-4-5"],
    };

    expect(settledUsageFromTurnTokenUsage(raw)).toEqual({
      uncachedInputTokens: 2_500,
      cachedInputTokens: 6_000,
      cacheCreationTokens: 1_500,
      outputTokens: 2_000,
      reasoningTokens: 800,
      totalTokens: 12_000,
      model: "claude-sonnet-4-5",
      costSource: "unpriced",
      costBasis: "unpriced",
    });
  });

  it("drops unavailable, local-command, missing-counter, and zero-token reports", () => {
    expect(
      settledUsageFromTurnTokenUsage({
        usageScope: "main_agent",
        usageStatus: "unavailable",
        hasSubagents: false,
      }),
    ).toBeUndefined();
    expect(
      settledUsageFromTurnTokenUsage({
        usageScope: "main_agent",
        usageStatus: "complete",
        inputTokens: 500,
        outputTokens: 100,
        localCommand: true,
        hasSubagents: false,
      }),
    ).toBeUndefined();
    expect(
      settledUsageFromTurnTokenUsage({
        usageScope: "main_agent",
        usageStatus: "partial",
        hasSubagents: false,
      }),
    ).toBeUndefined();
    expect(
      settledUsageFromTurnTokenUsage({
        usageScope: "main_agent",
        usageStatus: "complete",
        inputTokens: 0,
        outputTokens: 0,
        hasSubagents: false,
      }),
    ).toBeUndefined();
  });

  it("aggregates mixed priced, unpriced, and unreported turns without inventing $0", () => {
    const priced: SettledTurnUsage = {
      uncachedInputTokens: 1_000,
      cachedInputTokens: 500,
      cacheCreationTokens: 0,
      outputTokens: 400,
      reasoningTokens: 100,
      totalTokens: 1_900,
      model: "gpt-5",
      costUsd: 0.04,
      costSource: "modelPriced",
      costBasis: "publicRates",
    };
    const unpriced: SettledTurnUsage = {
      uncachedInputTokens: 2_000,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 600,
      reasoningTokens: 0,
      totalTokens: 2_600,
      model: "custom-local",
      costSource: "unpriced",
      costBasis: "unpriced",
    };

    const mixed = sumSettledTurnUsages([priced, undefined, unpriced]);
    expect(mixed).not.toBeNull();
    expect(mixed?.reportedCount).toBe(2);
    expect(mixed?.unreportedCount).toBe(1);
    expect(mixed?.pricedCount).toBe(1);
    expect(mixed?.unpricedCount).toBe(1);
    expect(mixed?.usage.totalTokens).toBe(4_500);
    expect(mixed?.usage.costUsd).toBeCloseTo(0.04, 6);
    expect(mixed?.models).toEqual(["gpt-5", "custom-local"]);

    const onlyUnpriced = sumSettledTurnUsages([unpriced, undefined]);
    expect(onlyUnpriced?.usage.costBasis).toBe("unpriced");
    expect(onlyUnpriced?.usage.costUsd).toBeUndefined();
  });

  it("formats compact token counts per locale and omits unpriced USD", () => {
    expect(formatCompactTurnTokens(12_480, "zh-CN")).toBe("1.2万");
    expect(formatCompactTurnTokens(850, "zh-CN")).toBe("850");
    expect(formatCompactTurnTokens(12_480, "en-US")).toBe("12.5k");
    expect(formatCompactTurnTokens(1_250_000, "en-US")).toBe("1.3M");
    expect(formatEstimatedTurnUsd(undefined, "unpriced")).toBeNull();
    expect(formatEstimatedTurnUsd(0, "unpriced")).toBeNull();
    expect(formatEstimatedTurnUsd(0.004, "modelPriced")).toBe("< $0.01");
    expect(formatEstimatedTurnUsd(0.042, "modelPriced")).toBe("$0.04");
  });
});
