import { describe, expect, it } from "@effect/vitest";
import type { TurnTokenUsage } from "@t3tools/contracts";
import { createOverrideRateTable, parseRateTable } from "./usagePricing.ts";
import { priceTurnTokenUsage } from "./turnUsageSettlement.ts";

describe("priceTurnTokenUsage", () => {
  const rates = parseRateTable({
    "claude-sonnet-4-5": {
      input_cost_per_token: 3 / 1_000_000,
      output_cost_per_token: 15 / 1_000_000,
      cache_read_input_token_cost: 0.3 / 1_000_000,
      cache_creation_input_token_cost: 3.75 / 1_000_000,
    },
  });

  const sampleTurn: TurnTokenUsage = {
    usageScope: "main_agent",
    usageStatus: "complete",
    inputTokens: 1_000_000,
    cachedInputTokens: 500_000,
    cacheCreationTokens: 200_000,
    outputTokens: 100_000,
    reasoningTokens: 40_000,
    hasSubagents: false,
    models: ["claude-sonnet-4-5"],
  };

  it("prices using public LiteLLM rates without double-counting reasoning tokens", () => {
    const settled = priceTurnTokenUsage({ turnTokenUsage: sampleTurn, rates });
    expect(settled).toBeDefined();
    expect(settled?.uncachedInputTokens).toBe(300_000);
    expect(settled?.cachedInputTokens).toBe(500_000);
    expect(settled?.cacheCreationTokens).toBe(200_000);
    expect(settled?.outputTokens).toBe(100_000);
    expect(settled?.reasoningTokens).toBe(40_000);
    expect(settled?.totalTokens).toBe(1_100_000);
    expect(settled?.costBasis).toBe("publicRates");
    expect(settled?.costSource).toBe("modelPriced");
    // 0.3*3 + 0.5*0.3 + 0.2*3.75 + 0.1*15 = 0.9 + 0.15 + 0.75 + 1.5 = 3.3
    expect(settled?.costUsd).toBeCloseTo(3.3, 6);
  });

  it("prioritizes custom overrides over provider-reported and public rates", () => {
    const overrides = createOverrideRateTable({
      "claude-sonnet-4-5": {
        inputCostPerMillionTokens: 10,
        outputCostPerMillionTokens: 20,
        cacheReadCostPerMillionTokens: 1,
        cacheWriteCostPerMillionTokens: 10,
      },
    });
    const settled = priceTurnTokenUsage({
      turnTokenUsage: sampleTurn,
      rates,
      priceOverrides: overrides,
      reportedCostUsd: 99,
    });
    expect(settled?.costBasis).toBe("customOverride");
    expect(settled?.costSource).toBe("modelPriced");
    // 0.3*10 + 0.5*1 + 0.2*10 + 0.1*20 = 3 + 0.5 + 2 + 2 = 7.5
    expect(settled?.costUsd).toBeCloseTo(7.5, 6);
  });

  it("honors provider-reported cost ahead of public rates when no override exists", () => {
    const settled = priceTurnTokenUsage({
      turnTokenUsage: sampleTurn,
      rates,
      reportedCostUsd: 1.25,
    });
    expect(settled?.costBasis).toBe("providerReported");
    expect(settled?.costSource).toBe("providerReported");
    expect(settled?.costUsd).toBe(1.25);
  });

  it("keeps unknown models unpriced with no costUsd instead of emitting $0", () => {
    const settled = priceTurnTokenUsage({
      turnTokenUsage: { ...sampleTurn, models: ["mystery-model-x"] },
      rates,
    });
    expect(settled?.costBasis).toBe("unpriced");
    expect(settled?.costSource).toBe("unpriced");
    expect(settled?.costUsd).toBeUndefined();
  });

  it("returns undefined for unavailable usage and local commands", () => {
    expect(
      priceTurnTokenUsage({
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "unavailable",
          hasSubagents: false,
        },
        rates,
      }),
    ).toBeUndefined();
    expect(
      priceTurnTokenUsage({
        turnTokenUsage: { ...sampleTurn, localCommand: true },
        rates,
      }),
    ).toBeUndefined();
  });
});
