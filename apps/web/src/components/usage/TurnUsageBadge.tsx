import type { SessionTurnUsageSummary } from "@t3tools/client-runtime/state/turn-usage";
import type { SettledTurnUsage, UsageCostBasis } from "@t3tools/contracts";
import { formatCompactTurnTokens, formatEstimatedTurnUsd } from "@t3tools/shared/turnUsage";
import { useGT, useLocale } from "gt-react";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

function costBasisLabel(gt: ReturnType<typeof useGT>, basis: UsageCostBasis): string {
  switch (basis) {
    case "providerReported":
      return gt("Reported by provider");
    case "customOverride":
      return gt("Custom price override");
    case "publicRates":
      return gt("Estimated from public rates");
    case "unpriced":
      return gt("No public rate for this model");
  }
}

function formatTurnUsageSummaryLabel(
  gt: ReturnType<typeof useGT>,
  usage: SettledTurnUsage,
  locale: string,
): string {
  const tokenText = formatCompactTurnTokens(usage.totalTokens, locale);
  const usd = formatEstimatedTurnUsd(usage.costUsd, usage.costSource);
  if (usd === null) {
    return gt("{tokens} tokens", { tokens: tokenText });
  }
  const approxPrefix = locale.toLowerCase().startsWith("zh") ? "≈ " : "~";
  return gt("{tokens} tokens · {cost}", {
    tokens: tokenText,
    cost: `${approxPrefix}${usd}`,
  });
}

export function formatCompactSessionUsageValue(usage: SettledTurnUsage, locale: string): string {
  const tokenText = formatCompactTurnTokens(usage.totalTokens, locale);
  const usd = formatEstimatedTurnUsd(usage.costUsd, usage.costSource);
  if (usd === null) return tokenText;
  const approxPrefix = locale.toLowerCase().startsWith("zh") ? "≈ " : "~";
  return `${tokenText} · ${approxPrefix}${usd}`;
}

export function TurnUsageTooltipContent({
  usage,
  sessionSummary,
}: {
  readonly usage: SettledTurnUsage;
  readonly sessionSummary?: {
    readonly reportedTurns: number;
    readonly totalTerminalTurns?: number | undefined;
    readonly unreportedTurns?: number | undefined;
    readonly pricedTurns?: number | undefined;
    readonly unpricedTurns?: number | undefined;
    readonly models?: readonly string[] | undefined;
  };
}) {
  const gt = useGT();
  const locale = useLocale();
  const fmt = (value: number) => Math.round(value).toLocaleString(locale);
  const usd = formatEstimatedTurnUsd(usage.costUsd, usage.costSource);
  const approxPrefix = locale.toLowerCase().startsWith("zh") ? "≈ " : "~";
  const hasInputBreakdown =
    usage.uncachedInputTokens > 0 || usage.cachedInputTokens > 0 || usage.cacheCreationTokens > 0;
  const models =
    sessionSummary?.models && sessionSummary.models.length > 0
      ? sessionSummary.models
      : usage.model
        ? [usage.model]
        : [];
  const totalInput =
    usage.uncachedInputTokens + usage.cachedInputTokens + usage.cacheCreationTokens;

  return (
    <div className="flex max-w-72 flex-col gap-1 text-2xs tabular-nums">
      <div className="flex items-center justify-between gap-4 font-medium text-foreground">
        <span>{sessionSummary ? gt("Session total") : gt("Turn total")}</span>
        <span>{gt("{count} tokens", { count: fmt(usage.totalTokens) })}</span>
      </div>

      {sessionSummary ? (
        <div className="flex items-center justify-between gap-4 text-muted-foreground">
          <span>{gt("Reported turns")}</span>
          <span>
            {sessionSummary.totalTerminalTurns !== undefined &&
            sessionSummary.totalTerminalTurns > sessionSummary.reportedTurns
              ? gt("{reported} of {total}", {
                  reported: sessionSummary.reportedTurns,
                  total: sessionSummary.totalTerminalTurns,
                })
              : `${sessionSummary.reportedTurns}`}
          </span>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-4 text-muted-foreground">
        <span>{gt("Estimated cost")}</span>
        <span className={cn(usd !== null && "text-foreground")}>
          {usd !== null ? `${approxPrefix}${usd}` : gt("Unavailable")}
        </span>
      </div>

      <div className="text-muted-foreground/90">
        {costBasisLabel(gt, usage.costBasis)}
        {sessionSummary &&
        sessionSummary.pricedTurns !== undefined &&
        sessionSummary.pricedTurns > 0 &&
        sessionSummary.unpricedTurns !== undefined &&
        sessionSummary.unpricedTurns > 0
          ? ` · ${gt("{count} unpriced turn(s) excluded", { count: sessionSummary.unpricedTurns })}`
          : null}
      </div>

      <div className="my-0.5 h-px bg-border/60" />

      {hasInputBreakdown ? (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-4 text-foreground/90">
            <span>{gt("Input")}</span>
            <span>{fmt(totalInput)}</span>
          </div>
          {usage.uncachedInputTokens > 0 ? (
            <div className="flex items-center justify-between gap-4 pl-2 text-muted-foreground">
              <span>{gt("Uncached")}</span>
              <span>{fmt(usage.uncachedInputTokens)}</span>
            </div>
          ) : null}
          {usage.cachedInputTokens > 0 ? (
            <div className="flex items-center justify-between gap-4 pl-2 text-muted-foreground">
              <span>{gt("Cache read")}</span>
              <span>{fmt(usage.cachedInputTokens)}</span>
            </div>
          ) : null}
          {usage.cacheCreationTokens > 0 ? (
            <div className="flex items-center justify-between gap-4 pl-2 text-muted-foreground">
              <span>{gt("Cache write")}</span>
              <span>{fmt(usage.cacheCreationTokens)}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-4 text-foreground/90">
          <span>{gt("Output")}</span>
          <span>{fmt(usage.outputTokens)}</span>
        </div>
        {usage.reasoningTokens > 0 ? (
          <div className="flex items-center justify-between gap-4 pl-2 text-muted-foreground">
            <span>{gt("Including reasoning")}</span>
            <span>{fmt(usage.reasoningTokens)}</span>
          </div>
        ) : null}
      </div>

      {models.length > 0 ? (
        <>
          <div className="my-0.5 h-px bg-border/60" />
          <div className="truncate text-muted-foreground">
            {models.length === 1
              ? gt("Model: {model}", { model: models[0]! })
              : gt("Models: {models}", { models: models.join(", ") })}
          </div>
        </>
      ) : null}

      {usage.usageStatus === "partial" ? (
        <div className="text-muted-foreground/85">{gt("Partial usage reported by provider.")}</div>
      ) : null}
      {sessionSummary?.unreportedTurns && sessionSummary.unreportedTurns > 0 ? (
        <div className="text-muted-foreground/85">
          {gt("Excludes {count} turn(s) without reported usage.", {
            count: sessionSummary.unreportedTurns,
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact inline token + estimated cost indicator.
 * Callers supply a `revealClassName` matching their parent hover group so the badge stays
 * hidden by default and fades in on hover, keyboard focus, open tooltip, or touch devices.
 */
export function TurnUsageBadge({
  usage,
  className,
  revealClassName,
  side = "top",
}: {
  readonly usage: SettledTurnUsage;
  readonly className?: string | undefined;
  readonly revealClassName?: string | undefined;
  readonly side?: "top" | "bottom" | "left" | "right";
}) {
  const gt = useGT();
  const locale = useLocale();
  const label = formatTurnUsageSummaryLabel(gt, usage, locale);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-slot="turn-usage-badge"
            aria-label={gt("Token usage: {summary}", { summary: label })}
            className={cn(
              "inline-flex shrink-0 cursor-default items-center rounded-sm px-1 py-0.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums transition-opacity duration-150 outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:opacity-100 data-popup-open:text-foreground",
              revealClassName,
              className,
            )}
          />
        }
      >
        {label}
      </TooltipTrigger>
      <TooltipPopup side={side} sideOffset={6}>
        <TurnUsageTooltipContent usage={usage} />
      </TooltipPopup>
    </Tooltip>
  );
}

/**
 * Compact always-on header pill for Bot session/collaboration cumulative token usage.
 */
export function SessionUsageHeaderBadge({
  summary,
  className,
}: {
  readonly summary: SessionTurnUsageSummary;
  readonly className?: string;
}) {
  const gt = useGT();
  const locale = useLocale();
  const value = formatCompactSessionUsageValue(summary.usage, locale);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-slot="bot-session-usage-badge"
            aria-label={gt("Session usage: {summary}", { summary: value })}
            className={cn(
              "inline-flex h-7 shrink-0 cursor-default items-center rounded-md px-2 text-2xs whitespace-nowrap text-muted-foreground tabular-nums transition-colors outline-none hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-background/60 data-popup-open:text-foreground [-webkit-app-region:no-drag]",
              className,
            )}
          />
        }
      >
        {value}
      </TooltipTrigger>
      <TooltipPopup side="bottom" sideOffset={6}>
        <TurnUsageTooltipContent
          usage={summary.usage}
          sessionSummary={{
            reportedTurns: summary.reportedTurns,
            totalTerminalTurns: summary.totalTerminalTurns,
            unreportedTurns: summary.unreportedTurns,
            pricedTurns: summary.pricedTurns,
            unpricedTurns: summary.unpricedTurns,
            models: summary.models,
          }}
        />
      </TooltipPopup>
    </Tooltip>
  );
}
