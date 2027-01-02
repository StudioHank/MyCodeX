import type { SettledTurnUsage } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { TooltipProvider } from "../ui/tooltip";
import { TurnUsageBadge } from "./TurnUsageBadge";

const pricedUsage: SettledTurnUsage = {
  uncachedInputTokens: 2_400,
  cachedInputTokens: 7_800,
  cacheCreationTokens: 0,
  outputTokens: 2_280,
  reasoningTokens: 900,
  totalTokens: 12_480,
  model: "claude-sonnet-4-5",
  costUsd: 0.04,
  costSource: "modelPriced",
  costBasis: "publicRates",
};

const unpricedUsage: SettledTurnUsage = {
  uncachedInputTokens: 1_200,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 400,
  reasoningTokens: 0,
  totalTokens: 1_600,
  model: "custom-model",
  costSource: "unpriced",
  costBasis: "unpriced",
};

it("stays hidden until the parent is hovered or focused, then shows full breakdown tooltip", async () => {
  await using screen = await render(
    <TooltipProvider delay={0}>
      <div className="group/assistant p-4">
        <p>Assistant response</p>
        <TurnUsageBadge
          usage={pricedUsage}
          revealClassName="opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100"
        />
      </div>
    </TooltipProvider>,
    { router: false },
  );

  const badge = screen.getByRole("button", { name: /Token usage:/i });
  await expect.element(badge).toBeInTheDocument();
  expect(getComputedStyle(badge.element()).opacity).toBe("0");

  await userEvent.hover(badge);
  await expect.element(page.getByText("Turn total")).toBeInTheDocument();
  await expect.element(page.getByText("Estimated from public rates")).toBeInTheDocument();
  await expect.element(page.getByText("Cache read")).toBeInTheDocument();
  await expect.element(page.getByText("Including reasoning")).toBeInTheDocument();
  await expect.element(page.getByText("Model: claude-sonnet-4-5")).toBeInTheDocument();
});

it("omits dollar amounts and explains when a model has no public rate", async () => {
  await using screen = await render(
    <TooltipProvider delay={0}>
      <TurnUsageBadge usage={unpricedUsage} />
    </TooltipProvider>,
    { router: false },
  );

  const badge = screen.getByRole("button", { name: /Token usage:/i });
  expect(badge.element().textContent).not.toContain("$");

  await userEvent.hover(badge);
  await expect.element(page.getByText("No public rate for this model")).toBeInTheDocument();
  await expect.element(page.getByText("Unavailable")).toBeInTheDocument();
});
