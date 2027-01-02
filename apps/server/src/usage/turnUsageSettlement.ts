import type { SettledTurnUsage, TurnTokenUsage } from "@t3tools/contracts";
import { settledUsageFromTurnTokenUsage } from "@t3tools/shared/turnUsage";

import { lookupRate, priceUsage, type RateTable } from "./usagePricing.ts";

export interface PriceTurnTokenUsageInput {
  readonly turnTokenUsage: TurnTokenUsage | undefined;
  readonly fallbackModel?: string | undefined;
  readonly reportedCostUsd?: number | null | undefined;
  readonly rates: RateTable;
  readonly priceOverrides?: RateTable | undefined;
}

/**
 * Combines real provider-reported `TurnTokenUsage` with the server's existing `usagePricing.ts`
 * rate tables (`customOverride` > `providerReported` > `publicRates` > `unpriced`).
 * Never invents token counts or emits `$0` for unpriced models.
 */
export function priceTurnTokenUsage(input: PriceTurnTokenUsageInput): SettledTurnUsage | undefined {
  const base = settledUsageFromTurnTokenUsage(input.turnTokenUsage, input.fallbackModel);
  if (base === undefined) return undefined;

  const model = base.model ?? "";
  const totals = {
    uncachedInputTokens: base.uncachedInputTokens,
    cachedInputTokens: base.cachedInputTokens,
    cacheCreationTokens: base.cacheCreationTokens,
    outputTokens: base.outputTokens,
    reasoningTokens: base.reasoningTokens,
  };
  const reportedCostUsd =
    input.reportedCostUsd !== undefined &&
    input.reportedCostUsd !== null &&
    Number.isFinite(input.reportedCostUsd)
      ? input.reportedCostUsd
      : null;

  const hasOverride = model.length > 0 && input.priceOverrides?.get(model.trim()) !== undefined;
  const priced = priceUsage(
    input.rates,
    {
      model,
      totals,
      speed: "standard",
      reportedCostUsd,
    },
    input.priceOverrides,
  );

  if (priced.costSource === "unpriced") {
    return {
      ...base,
      costSource: "unpriced",
      costBasis: "unpriced",
    };
  }

  const hasPublicRate = model.length > 0 && lookupRate(input.rates, model) !== null;
  const costBasis = hasOverride
    ? "customOverride"
    : priced.costSource === "providerReported"
      ? "providerReported"
      : hasPublicRate
        ? "publicRates"
        : "unpriced";

  if (costBasis === "unpriced") {
    return {
      ...base,
      costSource: "unpriced",
      costBasis: "unpriced",
    };
  }

  return {
    ...base,
    costUsd: priced.costUsd,
    costSource: priced.costSource,
    costBasis,
  };
}
