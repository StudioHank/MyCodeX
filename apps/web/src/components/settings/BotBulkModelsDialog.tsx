import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type BotRecord,
  type EnvironmentId,
  type ProviderOptionSelection,
} from "@t3tools/contracts";
import { useGT, useMessages, T } from "gt-react";
import { Fragment, useState } from "react";

import { cn } from "~/lib/utils";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildBotModelSlot, summarizeBotModelOptions } from "../bots/botModelOptions";
import { ComposerEffortColumn, ComposerPickerFooter } from "../chat/ComposerModelEffort";
import { FastBolt } from "../chat/EffortGlyph";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { responseSpeedLabel } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { decodeModelRef, encodeModelRef, formatBotModelDisplay } from "./BotEditorDialog";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settingsLayout";

export function BotRoleTitleBadge({
  roleTitle,
  className,
}: {
  readonly roleTitle?: string | null | undefined;
  readonly className?: string | undefined;
}) {
  const trimmed = roleTitle?.trim();
  if (!trimmed) return null;
  return (
    <SharedTooltipTrigger
      label={trimmed}
      render={
        <span
          data-bot-role-title=""
          className={cn(
            "inline-flex max-w-40 min-w-0 shrink-0 items-center rounded-sm border border-border/70 bg-card px-1.5 py-0.5 text-2xs leading-none font-medium text-muted-foreground",
            className,
          )}
        >
          <span className="truncate">{trimmed}</span>
        </span>
      }
    />
  );
}

function BotModelSummaryText({
  bot,
  entries,
}: {
  readonly bot: BotRecord;
  readonly entries: ReturnType<typeof providerInstanceEntriesFor> | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const slots: ReadonlyArray<{
    readonly key: "primary" | "fallback" | "reflection";
    readonly raw: string;
    readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
    readonly text: (model: string) => string;
  }> = [
    {
      key: "primary",
      raw: bot.primaryModel,
      options: bot.primaryModelOptions,
      text: (model) => gt("主模型 {model}", { model }),
    },
    ...(bot.fallbackModel
      ? [
          {
            key: "fallback" as const,
            raw: bot.fallbackModel,
            options: bot.fallbackModelOptions,
            text: (model: string) => gt("备用 {model}", { model }),
          },
        ]
      : []),
    ...(bot.reflectionModel
      ? [
          {
            key: "reflection" as const,
            raw: bot.reflectionModel,
            options: bot.reflectionModelOptions,
            text: (model: string) => gt("反思 {model}", { model }),
          },
        ]
      : []),
  ];

  const items = slots.map((slot) => {
    const decoded = entries ? decodeModelRef(slot.raw, entries) : undefined;
    const summary = summarizeBotModelOptions({
      options: slot.options,
      instanceId: decoded?.instanceId,
      model: decoded?.model,
      entries,
      resolve: messages,
    });
    return { slot, summary };
  });

  if (items.every(({ summary }) => !summary.effortLabel && !summary.speedLabel)) {
    return (
      <span className="break-all text-xs text-muted-foreground">
        {items.map(({ slot }) => slot.text(formatBotModelDisplay(slot.raw))).join(" · ")}
      </span>
    );
  }

  return (
    <span className="break-all text-xs text-muted-foreground">
      {items.map(({ slot, summary }, index) => (
        <Fragment key={slot.key}>
          {index > 0 ? " · " : null}
          <span className="inline-flex flex-wrap items-center gap-0.5 align-baseline">
            <span>{slot.text(formatBotModelDisplay(slot.raw))}</span>
            {summary.effortLabel || summary.speedLabel ? (
              <span className="inline-flex items-center gap-0.5">
                <span>（</span>
                {summary.effortLabel ? <span>{summary.effortLabel}</span> : null}
                {summary.speedLabel ? (
                  <span className="inline-flex items-center gap-0.5">
                    <FastBolt ultra={summary.speedLabel === "Ultrafast"} />
                    <span className="sr-only">
                      {responseSpeedLabel(summary.speedLabel, messages)}
                    </span>
                  </span>
                ) : null}
                <span>）</span>
              </span>
            ) : null}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

function EnvironmentBotModelSummary({
  bot,
  environmentId,
}: {
  readonly bot: BotRecord;
  readonly environmentId: EnvironmentId;
}) {
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const entries = providerInstanceEntriesFor(providers, settings ?? DEFAULT_SERVER_SETTINGS, null);
  return <BotModelSummaryText bot={bot} entries={entries} />;
}

export function BotModelSummary({
  bot,
  environmentId,
}: {
  readonly bot: BotRecord;
  readonly environmentId?: EnvironmentId;
}) {
  if (environmentId) {
    return <EnvironmentBotModelSummary bot={bot} environmentId={environmentId} />;
  }
  return <BotModelSummaryText bot={bot} entries={undefined} />;
}

type SlotMode = "keep" | "set" | "clear";
interface BulkSlotState {
  readonly mode: SlotMode;
  readonly value: string;
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly optionsTouched: boolean;
}

const KEEP_SLOT: BulkSlotState = {
  mode: "keep",
  value: "",
  options: undefined,
  optionsTouched: false,
};

const CLEAR_SLOT: BulkSlotState = {
  mode: "clear",
  value: "",
  options: undefined,
  optionsTouched: false,
};

function ModelField({
  label,
  required = false,
  state,
  onChange,
  environmentId,
}: {
  label: string;
  required?: boolean;
  state: BulkSlotState;
  onChange: (next: BulkSlotState) => void;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const unified = useEnvironmentSettings(environmentId);
  const entries = providerInstanceEntriesFor(providers, settings ?? DEFAULT_SERVER_SETTINGS, null);
  const { instanceId, model } = decodeModelRef(
    state.mode === "set" ? state.value : undefined,
    entries,
  );
  const slot = buildBotModelSlot({
    instanceId,
    model,
    modelOptions: state.options,
    entries,
    providers,
    unifiedSettings: unified,
    resolve: messages,
    onModelOptionsChange: (nextOptions) => {
      onChange({
        ...state,
        options: nextOptions && nextOptions.length > 0 ? nextOptions : undefined,
        optionsTouched: true,
      });
    },
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-32 text-sm font-medium">{label}</span>
      <select
        aria-label={label}
        className="h-8 rounded-md border bg-background px-2 text-sm"
        value={state.mode}
        onChange={(e) => {
          const nextMode = e.target.value as SlotMode;
          if (nextMode === "keep") {
            onChange(KEEP_SLOT);
          } else if (nextMode === "clear") {
            onChange(CLEAR_SLOT);
          } else {
            onChange({
              mode: "set",
              value: entries.length ? encodeModelRef(instanceId, model) : "",
              options: undefined,
              optionsTouched: false,
            });
          }
        }}
      >
        <option value="keep">{gt("保持不变")}</option>
        <option value="set">{gt("设置为")}</option>
        {!required && <option value="clear">{gt("清空")}</option>}
      </select>
      {state.mode === "set" && (
        <div className="min-w-40 flex-1">
          {entries.length ? (
            <ProviderModelPicker
              environmentId={environmentId}
              activeInstanceId={instanceId}
              model={model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={slot.modelOptionsByInstance}
              popupAlign="end"
              triggerClassName={cn(SETTINGS_PICKER_TRIGGER_CLASSNAME, "group/model-trigger")}
              triggerSuffix={slot.effort.suffix}
              triggerDetail={slot.effort.detail}
              effortColumn={<ComposerEffortColumn traits={slot.traitsInput} />}
              footer={<ComposerPickerFooter traits={slot.traitsInput} />}
              onInstanceModelChange={(id, m) => {
                const nextRef = encodeModelRef(id, m);
                if (nextRef === state.value) return;
                onChange({
                  mode: "set",
                  value: nextRef,
                  options: undefined,
                  optionsTouched: false,
                });
              }}
            />
          ) : (
            <Input
              aria-label={gt("{label}名称", { label })}
              placeholder={gt("输入模型名称")}
              value={state.value}
              onChange={(e) =>
                onChange({
                  mode: "set",
                  value: e.target.value,
                  options: undefined,
                  optionsTouched: false,
                })
              }
            />
          )}
        </div>
      )}
    </div>
  );
}

export function BotBulkModelsDialog({
  environmentId,
  bots,
  onClose,
}: {
  environmentId: EnvironmentId;
  bots: readonly BotRecord[];
  onClose: () => void;
}) {
  const gt = useGT();
  const update = useAtomCommand(serverEnvironment.bulkUpdateBotModels);
  const [selected, setSelected] = useState(() => new Set(bots.map((b) => b.id)));
  const [primary, setPrimary] = useState<BulkSlotState>(KEEP_SLOT);
  const [fallback, setFallback] = useState<BulkSlotState>(KEEP_SLOT);
  const [reflection, setReflection] = useState<BulkSlotState>(KEEP_SLOT);
  const [saving, setSaving] = useState(false);
  const botIds = bots.filter((b) => selected.has(b.id)).map((b) => b.id);
  const slots = [primary, fallback, reflection];
  const disabled =
    saving ||
    !botIds.length ||
    slots.every((s) => s.mode === "keep") ||
    slots.some((s) => s.mode === "set" && (!s.value.trim() || s.value.trim().endsWith("::")));
  async function apply() {
    if (disabled) return;
    setSaving(true);
    try {
      const result = await update({
        environmentId,
        input: {
          botIds,
          ...(primary.mode === "set"
            ? {
                primaryModel: primary.value.trim(),
                ...(primary.optionsTouched ? { primaryModelOptions: primary.options ?? null } : {}),
              }
            : {}),
          ...(fallback.mode === "clear"
            ? { fallbackModel: null }
            : fallback.mode === "set"
              ? {
                  fallbackModel: fallback.value.trim(),
                  ...(fallback.optionsTouched
                    ? { fallbackModelOptions: fallback.options ?? null }
                    : {}),
                }
              : {}),
          ...(reflection.mode === "clear"
            ? { reflectionModel: null }
            : reflection.mode === "set"
              ? {
                  reflectionModel: reflection.value.trim(),
                  ...(reflection.optionsTouched
                    ? { reflectionModelOptions: reflection.options ?? null }
                    : {}),
                }
              : {}),
        },
      });
      if (result._tag === "Success") {
        toastManager.add({
          type: "success",
          title: gt("已更新 {count} 个 Bot", { count: result.value.updatedCount }),
        });
        onClose();
      }
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-h-[calc(100dvh-4rem)] max-w-2xl overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            <T>批量配置模型</T>
          </DialogTitle>
          <DialogDescription>
            <T>下一轮对话或反思时生效。清空反思模型后，反思会使用备用模型或主模型。</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <ModelField
              environmentId={environmentId}
              label={gt("主执行模型")}
              required
              state={primary}
              onChange={(next) => setPrimary(next.mode === "clear" ? KEEP_SLOT : next)}
            />
            <ModelField
              environmentId={environmentId}
              label={gt("撞限额备用模型")}
              state={fallback}
              onChange={setFallback}
            />
            <ModelField
              environmentId={environmentId}
              label={gt("反思模型")}
              state={reflection}
              onChange={setReflection}
            />
            <div className="flex items-center justify-between border-t pt-3 text-sm">
              <span>
                {gt("已选 {count} / {total} 个 Bot", { count: botIds.length, total: bots.length })}
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setSelected(new Set(botIds.length === bots.length ? [] : bots.map((b) => b.id)))
                }
              >
                {botIds.length === bots.length ? gt("取消全选") : gt("全选")}
              </Button>
            </div>
            <div className="max-h-64 divide-y overflow-auto rounded-lg border">
              {bots.map((bot) => (
                <label
                  key={bot.id}
                  className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(bot.id)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(bot.id);
                      else next.delete(bot.id);
                      setSelected(next);
                    }}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-medium">
                      <span className="min-w-0 truncate">{bot.name}</span>
                      <BotRoleTitleBadge roleTitle={bot.roleTitle} />
                      {bot.paused && (
                        <span className="shrink-0 text-xs font-normal text-muted-foreground">
                          <T>已暂停</T>
                        </span>
                      )}
                    </span>
                    <BotModelSummary bot={bot} environmentId={environmentId} />
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            <T>取消</T>
          </Button>
          <Button disabled={disabled} onClick={() => void apply()}>
            {gt("应用到 {count} 个 Bot", { count: botIds.length })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
