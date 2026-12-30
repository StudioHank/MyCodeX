import { isReasoningControl, resolveSpeedTierLabel } from "@t3tools/client-runtime/model-traits";
import type {
  ProviderInstanceId,
  ProviderOptionSelection,
  ServerProvider,
} from "@t3tools/contracts";
import type { EffortDisplay } from "@t3tools/contracts/settings";
import { withImplicitFastModeDefault } from "@t3tools/shared/model";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import type { providerInstanceEntriesFor } from "../../providerInstances";
import { getProviderModelCapabilities } from "../../providerModels";
import { describeComposerEffort } from "../chat/ComposerModelEffort";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";

type InstanceEntries = ReturnType<typeof providerInstanceEntriesFor>;

const FALLBACK_REASONING_IDS = new Set(["reasoningEffort", "effort", "variant", "thinking"]);

export function areModelOptionsEqual(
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

export function buildBotModelSlot(input: {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly modelOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly entries: InstanceEntries;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly unifiedSettings: Parameters<typeof getCustomModelOptionsByInstance>[0] & {
    readonly effortDisplay: EffortDisplay;
  };
  readonly resolve: MessageResolver;
  readonly onModelOptionsChange: (
    nextOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
}) {
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    input.unifiedSettings,
    input.providers,
    input.instanceId,
    input.model,
  );
  const entry = input.entries.find((item) => item.instanceId === input.instanceId) ?? null;
  const models = entry?.models ?? [];
  const caps = entry ? getProviderModelCapabilities(models, input.model, entry.driverKind) : null;
  const effectiveModelOptions = caps
    ? withImplicitFastModeDefault(caps, input.modelOptions)
    : input.modelOptions;
  const traitsInput: TraitsSelectionInput | null = entry
    ? {
        provider: entry.driverKind,
        instanceId: entry.instanceId,
        model: input.model,
        models,
        modelOptions: effectiveModelOptions,
        onModelOptionsChange: input.onModelOptionsChange,
      }
    : null;
  const effort = describeComposerEffort(
    traitsInput,
    input.unifiedSettings.effortDisplay,
    "sm",
    input.resolve,
  );
  return { modelOptionsByInstance, traitsInput, effort };
}

export function summarizeBotModelOptions(input: {
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly instanceId?: ProviderInstanceId | undefined;
  readonly model?: string | undefined;
  readonly entries?: InstanceEntries | undefined;
  readonly resolve: MessageResolver;
}): {
  readonly effortLabel: string | null;
  readonly speedLabel: "Fast" | "Ultrafast" | null;
} {
  const { options, instanceId, model, entries, resolve } = input;
  if (!options || options.length === 0) {
    return { effortLabel: null, speedLabel: null };
  }

  let effortLabel: string | null = null;
  let speedLabel: "Fast" | "Ultrafast" | null = null;

  const entry =
    instanceId && entries ? (entries.find((item) => item.instanceId === instanceId) ?? null) : null;
  const caps =
    entry && model ? getProviderModelCapabilities(entry.models, model, entry.driverKind) : null;

  const descriptors = caps?.optionDescriptors;
  if (descriptors && descriptors.length > 0 && instanceId && model) {
    const reasoning = descriptors.find((descriptor) => isReasoningControl(descriptor));
    if (reasoning) {
      const selected = options.find((item) => item.id === reasoning.id);
      if (selected) {
        if (reasoning.type === "select") {
          effortLabel =
            reasoning.options.find((option) => option.id === selected.value)?.label ??
            String(selected.value);
        } else {
          effortLabel =
            selected.value === true
              ? resolve(msg("{option} On", { option: reasoning.label }))
              : resolve(msg("{option} Off", { option: reasoning.label }));
        }
      }
    }
    const serviceTier = options.find((item) => item.id === "serviceTier");
    if (serviceTier) {
      speedLabel = resolveSpeedTierLabel(serviceTier.value);
    } else if (options.some((item) => item.id === "fastMode" && item.value === true)) {
      speedLabel = "Fast";
    }
    return { effortLabel, speedLabel };
  }

  for (const selection of options) {
    if (selection.id === "serviceTier") {
      speedLabel = resolveSpeedTierLabel(selection.value);
      continue;
    }
    if (selection.id === "fastMode") {
      if (selection.value === true) speedLabel = "Fast";
      continue;
    }
    if (effortLabel === null && FALLBACK_REASONING_IDS.has(selection.id)) {
      effortLabel =
        typeof selection.value === "boolean"
          ? selection.value
            ? resolve(msg("On", { $context: "option state" }))
            : resolve(msg("Off", { $context: "option state" }))
          : selection.value;
    }
  }
  return { effortLabel, speedLabel };
}
