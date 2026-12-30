import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { m } from "~/i18n/messages";
import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { summarizeBotModelOptions } from "./botModelOptions";

function makeEntries(
  models: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<ProviderInstanceEntry> {
  const instanceId = ProviderInstanceId.make("codex");
  const driver = ProviderDriverKind.make("codex");
  return [
    {
      instanceId,
      driverKind: driver,
      displayName: "Codex",
      enabled: true,
      installed: true,
      status: "ready",
      isDefault: true,
      isAvailable: true,
      models,
      snapshot: {
        instanceId,
        driver,
        enabled: true,
        installed: true,
        version: "1.0.0",
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-12-30T00:00:00.000Z",
        models,
        slashCommands: [],
        skills: [],
      },
    },
  ];
}

describe("summarizeBotModelOptions", () => {
  const codexModel: ServerProviderModel = {
    slug: "gpt-5.4",
    name: "GPT-5.4",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          currentValue: "default",
          options: [
            { id: "default", label: "Standard" },
            { id: "priority", label: "Fast" },
            { id: "ultrafast", label: "Ultrafast" },
          ],
        },
      ],
    }),
  };

  it.each([
    { value: "fast", expected: "Fast" },
    { value: "priority", expected: "Fast" },
    { value: "ultrafast", expected: "Ultrafast" },
    { value: "default", expected: null },
  ] as const)("maps serviceTier $value to $expected with descriptors", ({ value, expected }) => {
    const entries = makeEntries([codexModel]);
    const summary = summarizeBotModelOptions({
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "serviceTier", value },
      ],
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
      entries,
      resolve: m,
    });
    expect(summary).toEqual({ effortLabel: "High", speedLabel: expected });
  });

  it.each([
    { value: "fast", expected: "Fast" },
    { value: "priority", expected: "Fast" },
    { value: "ultrafast", expected: "Ultrafast" },
  ] as const)("maps serviceTier $value to $expected without descriptors", ({ value, expected }) => {
    const summary = summarizeBotModelOptions({
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "serviceTier", value },
      ],
      resolve: m,
    });
    expect(summary).toEqual({ effortLabel: "high", speedLabel: expected });
  });

  it("recognizes boolean fastMode", () => {
    expect(
      summarizeBotModelOptions({
        options: [{ id: "fastMode", value: true }],
        resolve: m,
      }),
    ).toEqual({ effortLabel: null, speedLabel: "Fast" });
  });
});
