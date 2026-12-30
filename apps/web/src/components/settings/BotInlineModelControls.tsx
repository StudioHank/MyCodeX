import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_SERVER_SETTINGS,
  type BotDispatchRequest,
  type BotRecord,
  type EnvironmentId,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import {
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildBotModelSlot, summarizeBotModelOptions } from "../bots/botModelOptions";
import { summarizeBotRunningWork } from "../bots/PauseBotConfirmDialog";
import { ComposerEffortColumn, ComposerPickerFooter } from "../chat/ComposerModelEffort";
import { FastBolt } from "../chat/EffortGlyph";
import { ModelPickerContent, resolveModelPickerSelectedModel } from "../chat/ModelPickerContent";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { DockedPickerContext } from "../chat/ProviderModelPicker";
import { responseSpeedLabel } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { cn } from "~/lib/utils";
import { encodeModelRef, formatBotModelDisplay } from "./BotEditorDialog";

type BotModelSlotKey = "primary" | "fallback" | "reflection";

interface SlotSnapshot {
  readonly raw: string | null;
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
}

interface OptimisticSlotState extends SlotSnapshot {
  readonly seq: number;
  readonly baseRaw: string | null;
  readonly baseOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
}

function areModelOptionsEqual(
  left: ReadonlyArray<ProviderOptionSelection> | undefined,
  right: ReadonlyArray<ProviderOptionSelection> | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index]?.id !== b[index]?.id || a[index]?.value !== b[index]?.value) {
      return false;
    }
  }
  return true;
}

/** Matches only an explicit instance prefix or an exact model slug/name so unknown refs never inherit the first provider's icon. */
function resolveExactModelEntry(
  raw: string | null,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): { readonly entry: ProviderInstanceEntry; readonly model: string } | null {
  if (!raw) return null;
  const sepIndex = raw.indexOf("::");
  if (sepIndex > 0) {
    const instanceId = raw.slice(0, sepIndex);
    const model = raw.slice(sepIndex + 2);
    const entry = entries.find((candidate) => candidate.instanceId === instanceId);
    return entry ? { entry, model } : null;
  }
  const byExact = entries.find((candidate) =>
    candidate.models.some((model) => model.slug === raw || model.name === raw),
  );
  if (!byExact) return null;
  const matched = byExact.models.find((model) => model.slug === raw || model.name === raw);
  return { entry: byExact, model: matched?.slug ?? raw };
}

function buildSlotUpdatePayload(
  slotKey: BotModelSlotKey,
  nextRaw: string | null,
  nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
) {
  const normalizedOptions = nextOptions && nextOptions.length > 0 ? nextOptions : null;
  if (slotKey === "primary") {
    return {
      primaryModel: nextRaw ?? "",
      primaryModelOptions: normalizedOptions,
    };
  }
  if (slotKey === "fallback") {
    return nextRaw === null
      ? { fallbackModel: null, fallbackModelOptions: null }
      : { fallbackModel: nextRaw, fallbackModelOptions: normalizedOptions };
  }
  return nextRaw === null
    ? { reflectionModel: null, reflectionModelOptions: null }
    : { reflectionModel: nextRaw, reflectionModelOptions: normalizedOptions };
}

function readSlotFromBot(bot: BotRecord, slotKey: BotModelSlotKey): SlotSnapshot {
  if (slotKey === "primary") {
    return { raw: bot.primaryModel, options: bot.primaryModelOptions };
  }
  if (slotKey === "fallback") {
    return { raw: bot.fallbackModel ?? null, options: bot.fallbackModelOptions };
  }
  return { raw: bot.reflectionModel ?? null, options: bot.reflectionModelOptions };
}

function BotInlineModelChip({
  bot,
  slotKey,
  environmentId,
  hasRunningWork,
  entries,
  providers,
  unifiedSettings,
  optimistic,
  onSaveSlot,
}: {
  readonly bot: BotRecord;
  readonly slotKey: BotModelSlotKey;
  readonly environmentId: EnvironmentId;
  readonly hasRunningWork: boolean;
  readonly entries: ReturnType<typeof providerInstanceEntriesFor>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly unifiedSettings: Parameters<typeof buildBotModelSlot>[0]["unifiedSettings"];
  readonly optimistic: OptimisticSlotState | null;
  readonly onSaveSlot: (
    slotKey: BotModelSlotKey,
    nextRaw: string | null,
    nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
    serverSlot: SlotSnapshot,
    currentSlot: SlotSnapshot,
  ) => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [manualDraft, setManualDraft] = useState("");

  const serverSlot = readSlotFromBot(bot, slotKey);
  const useOptimistic =
    optimistic !== null &&
    serverSlot.raw === optimistic.baseRaw &&
    areModelOptionsEqual(serverSlot.options, optimistic.baseOptions);
  const activeRaw = useOptimistic ? optimistic.raw : serverSlot.raw;
  const activeOptions = useOptimistic ? optimistic.options : serverSlot.options;
  const currentSlot: SlotSnapshot = { raw: activeRaw, options: activeOptions };

  const exactMatch = resolveExactModelEntry(activeRaw, entries);
  const matchedEntry = exactMatch?.entry ?? null;
  const activeInstanceId: ProviderInstanceId =
    matchedEntry?.instanceId ?? entries[0]?.instanceId ?? NO_PROVIDER_MODEL_SELECTION.instanceId;
  const activeModel = exactMatch
    ? exactMatch.model
    : activeRaw
      ? formatBotModelDisplay(activeRaw)
      : "";

  const slotLabel =
    slotKey === "primary" ? gt("主") : slotKey === "fallback" ? gt("备用") : gt("反思");
  const slotFullLabel =
    slotKey === "primary" ? gt("主模型") : slotKey === "fallback" ? gt("备用模型") : gt("反思模型");
  const unsetText = slotKey === "reflection" ? gt("自动") : gt("未设置");
  const modelDisplay = activeRaw ? formatBotModelDisplay(activeRaw) : unsetText;

  const summary = summarizeBotModelOptions({
    options: activeOptions,
    instanceId: matchedEntry?.instanceId,
    model: activeModel || undefined,
    entries,
    resolve: messages,
  });

  const focusEffort = () => {
    const column = popupRef.current?.querySelector("[data-model-picker-effort]");
    const level =
      column?.querySelector<HTMLElement>(
        '[data-effort-level][aria-checked="true"]:not(:disabled)',
      ) ?? column?.querySelector<HTMLElement>("[data-effort-level]:not(:disabled)");
    level?.focus({ preventScroll: true });
    level?.scrollIntoView({ block: "nearest" });
  };

  const slot = buildBotModelSlot({
    instanceId: activeInstanceId,
    model: matchedEntry ? activeModel : "",
    modelOptions: matchedEntry ? activeOptions : undefined,
    entries,
    providers,
    unifiedSettings,
    resolve: messages,
    onModelOptionsChange: (nextOptions) => {
      if (!activeRaw) return;
      const normalized = nextOptions && nextOptions.length > 0 ? nextOptions : undefined;
      void onSaveSlot(slotKey, activeRaw, normalized, serverSlot, currentSlot);
    },
  });

  const selectedCatalogModel = matchedEntry
    ? resolveModelPickerSelectedModel({
        driverKind: matchedEntry.driverKind,
        model: activeModel,
        options: slot.modelOptionsByInstance.get(matchedEntry.instanceId) ?? [],
      })
    : undefined;
  const effortHeaderModelLabel = selectedCatalogModel
    ? getTriggerDisplayModelName(selectedCatalogModel, matchedEntry?.driverKind)
    : modelDisplay;

  const ariaLabelParts = [
    `${bot.name} ${slotFullLabel}`,
    modelDisplay,
    summary.effortLabel,
    summary.speedLabel ? responseSpeedLabel(summary.speedLabel, messages) : null,
  ].filter(Boolean);

  const tooltipText = [
    matchedEntry ? `${matchedEntry.displayName} · ${modelDisplay}` : modelDisplay,
    summary.effortLabel ? `(${summary.effortLabel})` : null,
    hasRunningWork ? gt("修改后将在下次回复或新任务生效") : null,
  ]
    .filter(Boolean)
    .join(" ");

  const canClearOptional = slotKey !== "primary" && activeRaw !== null;

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen && entries.length === 0) {
      setManualDraft(activeRaw ?? "");
    }
  };

  const handleManualApply = () => {
    const trimmed = manualDraft.trim();
    if (!trimmed) {
      if (slotKey !== "primary") {
        void onSaveSlot(slotKey, null, undefined, serverSlot, currentSlot);
        setOpen(false);
      }
      return;
    }
    void onSaveSlot(
      slotKey,
      trimmed,
      trimmed === activeRaw ? activeOptions : undefined,
      serverSlot,
      currentSlot,
    );
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-bot-model-chip={slotKey}
            data-bot-id={bot.id}
            aria-label={ariaLabelParts.join(" ")}
            className="group/bot-model-chip inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-left text-xs leading-tight text-muted-foreground transition-colors hover:border-border/60 hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:border-border/70 data-popup-open:bg-accent data-popup-open:text-foreground"
          />
        }
      >
        <span className="shrink-0 text-muted-foreground/80 group-hover/bot-model-chip:text-muted-foreground">
          {slotLabel}
        </span>
        {activeRaw && matchedEntry ? (
          <span
            data-slot="bot-model-provider-icon"
            className="inline-flex shrink-0 items-center"
            aria-hidden="true"
          >
            <ProviderInstanceIcon
              driverKind={matchedEntry.driverKind}
              displayName={matchedEntry.displayName}
              accentColor={matchedEntry.accentColor}
              acpRegistryAgentId={matchedEntry.acpRegistryAgentId}
              acpRegistryIconUrl={matchedEntry.acpRegistryIconUrl}
              showBadge={shouldShowInstanceBadge(matchedEntry, entries)}
              size="compact"
              indicatorBackground="var(--card)"
              className="size-3.5 text-foreground"
              iconClassName="size-3.5"
              badgeClassName="-right-1 -bottom-1 h-2.5 min-w-2.5 px-0.5 text-5xs"
            />
          </span>
        ) : null}
        <SharedTooltipTrigger
          label={tooltipText}
          render={
            <span
              className={cn(
                "min-w-0 truncate",
                activeRaw ? "text-foreground/90" : "text-muted-foreground/75",
              )}
            />
          }
        >
          {modelDisplay}
        </SharedTooltipTrigger>
        {activeRaw && (summary.effortLabel || summary.speedLabel) ? (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-muted-foreground">
            {summary.effortLabel ? <span>({summary.effortLabel})</span> : null}
            {summary.speedLabel ? (
              <span className="inline-flex items-center">
                <FastBolt ultra={summary.speedLabel === "Ultrafast"} />
                <span className="sr-only">{responseSpeedLabel(summary.speedLabel, messages)}</span>
              </span>
            ) : null}
          </span>
        ) : null}
        <ChevronDownIcon
          aria-hidden="true"
          className="size-3 shrink-0 text-muted-foreground/70 transition-colors group-hover/bot-model-chip:text-foreground group-data-popup-open/bot-model-chip:text-foreground"
        />
      </PopoverTrigger>
      <PopoverPopup
        ref={(popup) => {
          popupRef.current = popup;
        }}
        initialFocus={
          entries.length > 0 ? (isCoarsePointer ? popupRef : searchInputRef) : undefined
        }
        align="start"
        collisionAvoidance={{ side: "shift", align: "shift" }}
        className="before:hidden"
        padding="none"
        touchBackdrop
      >
        {entries.length > 0 ? (
          <DockedPickerContext value={{ modelLabel: activeRaw ? effortHeaderModelLabel : "" }}>
            <div className="flex max-h-(--available-height) flex-col">
              <div className="flex h-86.5 min-h-0 max-sm:h-auto max-sm:flex-col">
                <ModelPickerContent
                  searchInputRef={searchInputRef}
                  environmentId={environmentId}
                  workspaceCwd={null}
                  activeInstanceId={activeInstanceId}
                  model={matchedEntry ? activeModel : ""}
                  lockedProvider={null}
                  lockedContinuationGroupKey={null}
                  instanceEntries={entries}
                  modelOptionsByInstance={slot.modelOptionsByInstance}
                  terminalOpen={false}
                  docked
                  onFocusEffort={focusEffort}
                  onRequestClose={() => setOpen(false)}
                  onInstanceModelChange={(instanceId, model) => {
                    const nextRef = encodeModelRef(instanceId, model);
                    if (nextRef === activeRaw) return;
                    void onSaveSlot(slotKey, nextRef, undefined, serverSlot, currentSlot);
                    window.requestAnimationFrame(focusEffort);
                  }}
                />
                <div
                  data-model-picker-effort
                  className="flex min-h-0 w-48 flex-col border-l border-border/70 bg-muted/40 sm:shrink-0 max-sm:h-64 max-sm:w-full max-sm:border-t max-sm:border-l-0"
                  onKeyDown={(event) => {
                    if (
                      event.key !== "ArrowLeft" ||
                      event.altKey ||
                      event.ctrlKey ||
                      event.metaKey
                    ) {
                      return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    searchInputRef.current?.focus();
                  }}
                >
                  <ComposerEffortColumn traits={slot.traitsInput} />
                </div>
              </div>
              <ComposerPickerFooter traits={slot.traitsInput} />
              {canClearOptional ? (
                <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/20 px-3 py-1.5">
                  <span className="text-2xs text-muted-foreground">
                    {slotKey === "fallback" ? (
                      <T>撞限额时自动切换</T>
                    ) : (
                      <T>清空后自动跟随备用或主模型</T>
                    )}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      void onSaveSlot(slotKey, null, undefined, serverSlot, currentSlot);
                      setOpen(false);
                    }}
                  >
                    {slotKey === "fallback" ? gt("清空备用模型") : gt("恢复默认")}
                  </Button>
                </div>
              ) : null}
            </div>
          </DockedPickerContext>
        ) : (
          <div className="flex w-72 flex-col gap-2 p-3">
            <Input
              aria-label={slotFullLabel}
              placeholder={gt("输入模型名称")}
              value={manualDraft}
              onChange={(event) => setManualDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleManualApply();
                }
              }}
            />
            <div className="flex items-center justify-end gap-2">
              {canClearOptional ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    void onSaveSlot(slotKey, null, undefined, serverSlot, currentSlot);
                    setOpen(false);
                  }}
                >
                  {slotKey === "fallback" ? gt("清空备用模型") : gt("恢复默认")}
                </Button>
              ) : null}
              <Button size="xs" onClick={handleManualApply}>
                <T>应用</T>
              </Button>
            </div>
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}

export function BotInlineModelControls({
  bot,
  environmentId,
  dispatches,
}: {
  readonly bot: BotRecord;
  readonly environmentId: EnvironmentId;
  readonly dispatches: ReadonlyArray<BotDispatchRequest>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const unifiedSettings = useEnvironmentSettings(environmentId);
  const bulkUpdateBotModels = useAtomCommand(serverEnvironment.bulkUpdateBotModels, {
    reportFailure: false,
  });
  const entries = providerInstanceEntriesFor(providers, settings ?? DEFAULT_SERVER_SETTINGS, null);
  const hasRunningWork = summarizeBotRunningWork(bot, dispatches).hasRunningWork;

  const seqRef = useRef<Record<BotModelSlotKey, number>>({
    primary: 0,
    fallback: 0,
    reflection: 0,
  });
  const [optimisticBySlot, setOptimisticBySlot] = useState<
    Partial<Record<BotModelSlotKey, OptimisticSlotState>>
  >({});

  const handleSaveSlot = async (
    slotKey: BotModelSlotKey,
    nextRaw: string | null,
    nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
    serverSlot: SlotSnapshot,
    currentSlot: SlotSnapshot,
  ) => {
    if (slotKey === "primary" && !nextRaw?.trim()) return;
    if (nextRaw === currentSlot.raw && areModelOptionsEqual(nextOptions, currentSlot.options)) {
      return;
    }

    const seq = seqRef.current[slotKey] + 1;
    seqRef.current[slotKey] = seq;
    setOptimisticBySlot((prev) => ({
      ...prev,
      [slotKey]: {
        seq,
        baseRaw: serverSlot.raw,
        baseOptions: serverSlot.options,
        raw: nextRaw,
        options: nextOptions,
      },
    }));

    const result = await bulkUpdateBotModels({
      environmentId,
      input: {
        botIds: [bot.id],
        ...buildSlotUpdatePayload(slotKey, nextRaw, nextOptions),
      },
    });

    if (result._tag === "Success") {
      if (seq === seqRef.current[slotKey] && hasRunningWork) {
        toastManager.add({
          type: "info",
          title: gt("已保存，将在下次回复或新任务生效"),
        });
      }
      return;
    }

    setOptimisticBySlot((prev) => {
      if (prev[slotKey]?.seq !== seq) return prev;
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });
    const detail = errorDisplayMessage(squashAtomCommandFailure(result), messages);
    toastManager.add({
      type: "error",
      title: gt("模型保存失败，已恢复原设置"),
      description: detail || gt("请检查环境连接后重试。"),
    });
  };

  const slotKeys: ReadonlyArray<BotModelSlotKey> = ["primary", "fallback", "reflection"];

  return (
    <div className="-ml-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs">
      {slotKeys.map((slotKey) => (
        <BotInlineModelChip
          key={slotKey}
          bot={bot}
          slotKey={slotKey}
          environmentId={environmentId}
          hasRunningWork={hasRunningWork}
          entries={entries}
          providers={providers}
          unifiedSettings={unifiedSettings}
          optimistic={optimisticBySlot[slotKey] ?? null}
          onSaveSlot={handleSaveSlot}
        />
      ))}
    </div>
  );
}
