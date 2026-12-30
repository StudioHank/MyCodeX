import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import {
  BotId,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type BotDispatchRequest,
  type BotRecord,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";

const environmentId = EnvironmentId.make("env-test");

const state = vi.hoisted(() => ({
  botsAtom: null as unknown as Atom.Writable<
    AsyncResult.AsyncResult<{
      readonly bots: ReadonlyArray<BotRecord>;
      readonly dispatches: ReadonlyArray<BotDispatchRequest>;
    }>
  >,
  providers: [] as ServerProvider[],
  upsertBot: vi.fn(async (_arg: unknown) => ({ _tag: "Success" as const, value: {} })),
  bulkUpdateBotModels: vi.fn(async (_arg: unknown) => ({
    _tag: "Success" as const,
    value: { updatedCount: 1 },
  })),
  setPaused: vi.fn(async (_arg: unknown) => ({ _tag: "Success" as const, value: {} })),
  deleteBot: vi.fn(async (_arg: unknown) => ({ _tag: "Success" as const, value: {} })),
  permissionAtom: null as unknown as Atom.Writable<boolean>,
  settingsAtom: null as unknown as Atom.Writable<typeof DEFAULT_SERVER_SETTINGS>,
}));

vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    environments: [
      {
        environmentId,
        label: "Local",
        connection: { phase: "connected" },
        serverConfig: { settings: DEFAULT_SERVER_SETTINGS },
      },
    ],
  }),
  useOptionalSettingsScope: () => null,
}));

vi.mock("../../hooks/useSettings", async (original) => ({
  ...(await original()),
  useEnvironmentSettings: () => DEFAULT_UNIFIED_SETTINGS,
  usePrimarySettingsAvailable: () => true,
}));

vi.mock("../../state/environments", async (original) => ({
  ...(await original()),
  useEnvironmentProviders: () =>
    state.providers.length > 0 ? new Map([[environmentId, state.providers]]) : new Map(),
  usePrimaryEnvironmentId: () => environmentId,
  usePrimaryEnvironment: () => ({ environmentId, label: "Local" }),
}));

vi.mock("../../state/session", async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  useEnvironmentsWithScope: () => new Set([environmentId]),
}));

vi.mock("../../state/entities", async (original) => ({
  ...(await original()),
  useServerConfigs: () => new Map(),
}));

vi.mock("../../state/server", async (original) => {
  const actual = await original<typeof import("../../state/server")>();
  const upsertCmd = Object.assign((arg: unknown) => state.upsertBot(arg), {
    permissionAtom: () => state.permissionAtom,
  });
  const clearEvolvedSoulCmd = Object.assign(async () => ({ _tag: "Success" as const, value: {} }), {
    permissionAtom: () => state.permissionAtom,
  });
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      botsLive: () => state.botsAtom,
      settingsValueAtom: () => state.settingsAtom,
      setBotPaused: (arg: unknown) => state.setPaused(arg),
      deleteBot: (arg: unknown) => state.deleteBot(arg),
      upsertBot: upsertCmd,
      bulkUpdateBotModels: (arg: unknown) => state.bulkUpdateBotModels(arg),
      clearBotEvolvedSoul: clearEvolvedSoulCmd,
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: (...args: never[]) => unknown) => cmd,
}));

import { ToastProvider } from "../ui/toast";
import { BotsSettingsPanel } from "./BotsSettingsPanel";

function makeBot(
  overrides: Omit<Partial<BotRecord>, "id"> & { id: string; name: string },
): BotRecord {
  const now = IsoDateTime.make("2026-12-30T00:00:00.000Z");
  return {
    avatarColor: "#0f766e",
    soul: "负责日常研发与测试。",
    primaryModel: "gpt-5.4",
    paused: false,
    workspaceDir: "/test",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
    id: BotId.make(overrides.id),
  };
}

function setup(
  bots: ReadonlyArray<BotRecord>,
  options?: {
    readonly dispatches?: ReadonlyArray<BotDispatchRequest>;
    readonly providers?: ReadonlyArray<ServerProvider>;
  },
) {
  state.providers = options?.providers ? [...options.providers] : [];
  state.upsertBot.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.bulkUpdateBotModels
    .mockReset()
    .mockResolvedValue({ _tag: "Success", value: { updatedCount: 1 } });
  state.setPaused.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.deleteBot.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.botsAtom = Atom.make<
    AsyncResult.AsyncResult<{
      readonly bots: ReadonlyArray<BotRecord>;
      readonly dispatches: ReadonlyArray<BotDispatchRequest>;
    }>
  >(AsyncResult.success({ bots, dispatches: options?.dispatches ?? [] }));
  state.permissionAtom = Atom.make(true);
  state.settingsAtom = Atom.make(DEFAULT_SERVER_SETTINGS);
  return AtomRegistry.make();
}

function makeTestProviders(): ServerProvider[] {
  const now = IsoDateTime.make("2026-12-30T00:00:00.000Z");
  return [
    {
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: now,
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "gpt-6.3-astra",
          name: "GPT-6.3 Astra",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "reasoningEffort",
                label: "Reasoning effort",
                type: "select",
                options: [
                  { id: "low", label: "Low" },
                  { id: "medium", label: "Medium", isDefault: true },
                  { id: "high", label: "High" },
                ],
              },
              {
                id: "serviceTier",
                label: "Service tier",
                type: "select",
                options: [
                  { id: "default", label: "Standard" },
                  { id: "fast", label: "Fast" },
                ],
              },
            ],
          },
        },
        {
          slug: "gpt-plain",
          name: "GPT Plain",
          isCustom: false,
          capabilities: { optionDescriptors: [] },
        },
      ],
    },
    {
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: now,
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "gemini-helium",
          name: "Gemini Helium",
          isCustom: false,
          capabilities: { optionDescriptors: [] },
        },
      ],
    },
    {
      instanceId: ProviderInstanceId.make("custom-ep"),
      driver: ProviderDriverKind.make("openaiCompatible"),
      displayName: "Relay Proxy",
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: now,
      slashCommands: [],
      skills: [],
      models: [
        {
          slug: "qwen-coder",
          name: "Qwen Coder",
          isCustom: true,
          capabilities: { optionDescriptors: [] },
        },
      ],
    },
  ];
}

describe("BotsSettingsPanel", () => {
  it("renders roleTitle badge immediately after running/paused status pill, omits empty values, and stays clear in dark mode", async () => {
    const bots = [
      makeBot({ id: "ethan", name: "Ethan", roleTitle: "开发工程师", paused: false }),
      makeBot({ id: "alam", name: "Alam", roleTitle: "MX产品经理", paused: true }),
      makeBot({ id: "empty", name: "EmptyRole", roleTitle: "   ", paused: false }),
      makeBot({ id: "none", name: "NoRole", paused: true }),
    ];
    const registry = setup(bots);

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <BotsSettingsPanel />
      </RegistryContext.Provider>,
    );

    const rows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-slot="settings-row"]'),
    );
    expect(rows).toHaveLength(4);

    // Running bot with roleTitle: badge sits immediately after status pill.
    const ethanStatus = rows[0]!.querySelector<HTMLElement>('[data-slot="badge"]')!;
    const ethanRole = rows[0]!.querySelector<HTMLElement>("[data-bot-role-title]")!;
    expect(ethanStatus.textContent).toBe("运行中");
    expect(ethanRole.textContent).toBe("开发工程师");
    expect(ethanStatus.nextElementSibling).toBe(ethanRole);
    expect(ethanRole.className).toContain("rounded-sm");
    expect(ethanRole.className).toContain("border-border/70");
    expect(ethanRole.className).toContain("bg-card");
    expect(ethanRole.className).toContain("text-muted-foreground");

    // Paused bot with roleTitle: badge sits immediately after paused pill.
    const alamStatus = rows[1]!.querySelector<HTMLElement>('[data-slot="badge"]')!;
    const alamRole = rows[1]!.querySelector<HTMLElement>("[data-bot-role-title]")!;
    expect(alamStatus.textContent).toBe("已暂停");
    expect(alamRole.textContent).toBe("MX产品经理");
    expect(alamStatus.nextElementSibling).toBe(alamRole);

    // Empty / missing roleTitle: no empty badge box rendered.
    expect(rows[2]!.querySelector("[data-bot-role-title]")).toBeNull();
    expect(rows[3]!.querySelector("[data-bot-role-title]")).toBeNull();

    // Dark theme contrast check: badge keeps semantic hairline border and muted card surface.
    document.documentElement.classList.add("dark");
    try {
      const darkBorder = getComputedStyle(ethanRole).borderColor;
      const darkStatusBg = getComputedStyle(ethanStatus).backgroundColor;
      const darkRoleBg = getComputedStyle(ethanRole).backgroundColor;
      expect(darkBorder).not.toBe("rgba(0, 0, 0, 0)");
      expect(darkRoleBg).not.toBe(darkStatusBg);
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("truncates long roleTitle with tooltip and keeps row controls unclipped in narrow viewports", async () => {
    const longRole = "资深跨部门数仓架构与指标治理专家团队负责人";
    const bots = [
      makeBot({
        id: "long",
        name: "超长名字数字员工用来验证窄屏布局",
        roleTitle: longRole,
        paused: false,
      }),
    ];
    const registry = setup(bots);

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <div className="w-105">
          <BotsSettingsPanel />
        </div>
      </RegistryContext.Provider>,
    );

    const row = screen.container.querySelector<HTMLElement>('[data-slot="settings-row"]')!;
    const roleBadge = row.querySelector<HTMLElement>("[data-bot-role-title]")!;
    const innerText = roleBadge.firstElementChild as HTMLElement;
    expect(innerText.scrollWidth).toBeGreaterThan(innerText.clientWidth);

    const deleteButton = screen.getByRole("button", {
      name: /删除 超长名字数字员工用来验证窄屏布局/,
    });
    const rowRect = row.getBoundingClientRect();
    const deleteRect = deleteButton.element().getBoundingClientRect();
    expect(deleteRect.right).toBeLessThanOrEqual(rowRect.right + 1);
    expect(deleteRect.width).toBeGreaterThan(0);

    await userEvent.hover(roleBadge);
    await vi.waitFor(() => {
      const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
      expect(popup?.textContent).toBe(longRole);
    });
  });

  it("edits and clears roleTitle via BotEditorDialog and removes badge immediately after snapshot update", async () => {
    const initialBot = makeBot({ id: "ethan", name: "Ethan", roleTitle: "开发工程师" });
    const registry = setup([initialBot]);

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <BotsSettingsPanel />
      </RegistryContext.Provider>,
    );

    await expect.element(screen.getByText("开发工程师")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "编辑" }));
    const roleInput = page.getByLabelText("角色头衔（可选）");
    await expect.element(roleInput).toHaveValue("开发工程师");
    await userEvent.clear(roleInput);
    await userEvent.click(page.getByRole("button", { name: "保存修改" }));

    expect(state.upsertBot).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        input: expect.objectContaining({
          id: initialBot.id,
          roleTitle: null,
        }),
      }),
    );

    await expect
      .element(page.getByRole("heading", { name: "编辑数字员工 Bot" }))
      .not.toBeInTheDocument();

    const clearedBot = makeBot({ id: "ethan", name: "Ethan" });
    await act(() => {
      registry.set(state.botsAtom, AsyncResult.success({ bots: [clearedBot], dispatches: [] }));
    });
    expect(screen.container.querySelector("[data-bot-role-title]")).toBeNull();
  });

  it("renders inline model chips for all three slots with ProviderInstanceIcon and no fabricated icon for unknown refs", async () => {
    const providers = makeTestProviders();
    const bots = [
      makeBot({
        id: "cody",
        name: "Cody",
        paused: true,
        primaryModel: "codex::gpt-6.3-astra",
        primaryModelOptions: [{ id: "reasoningEffort", value: "medium" }],
        fallbackModel: "antigravity::gemini-helium",
        reflectionModel: "custom-ep::qwen-coder",
      }),
      makeBot({
        id: "orphan",
        name: "Orphan",
        paused: false,
        primaryModel: "removed-instance::ghost-model",
      }),
    ];
    const registry = setup(bots, { providers });

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <BotsSettingsPanel />
        </ToastProvider>
      </RegistryContext.Provider>,
    );

    const rows = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-slot="settings-row"]'),
    );
    const codyChips = Array.from(
      rows[0]!.querySelectorAll<HTMLButtonElement>("[data-bot-model-chip]"),
    );
    expect(codyChips).toHaveLength(3);
    expect(codyChips.map((chip) => chip.dataset.botModelChip)).toEqual([
      "primary",
      "fallback",
      "reflection",
    ]);

    // Lightweight default state: no hard opaque border boxes at rest.
    for (const chip of codyChips) {
      expect(chip.className).toContain("border-transparent");
      expect(chip.disabled).toBe(false);
    }

    // All three slots show matched provider icons (OpenAI/Antigravity SVG, openaiCompatible initials tile).
    expect(codyChips[0]!.querySelector("svg")).not.toBeNull();
    expect(codyChips[0]!.textContent).toContain("gpt-6.3-astra");
    expect(codyChips[0]!.textContent).toContain("(Medium)");
    expect(codyChips[1]!.querySelector("svg")).not.toBeNull();
    expect(codyChips[1]!.textContent).toContain("gemini-helium");
    expect(codyChips[2]!.textContent).toContain("qwen-coder");
    expect(codyChips[2]!.querySelector('[data-slot="bot-model-provider-icon"]')).not.toBeNull();

    // Unmatched/removed instance does NOT fabricate the first provider's brand icon.
    const orphanPrimary = rows[1]!.querySelector<HTMLButtonElement>(
      '[data-bot-model-chip="primary"]',
    )!;
    expect(orphanPrimary.querySelector('[data-slot="bot-model-provider-icon"]')).toBeNull();
    expect(orphanPrimary.textContent).toContain("ghost-model");
  });

  it("saves model, effort, and clear actions inline immediately, warns without interrupting running bots, and rolls back on failure", async () => {
    const providers = makeTestProviders();
    const bot = makeBot({
      id: "bob",
      name: "Bob",
      paused: false,
      primaryModel: "codex::gpt-6.3-astra",
      primaryModelOptions: [{ id: "reasoningEffort", value: "medium" }],
      fallbackModel: "antigravity::gemini-helium",
      messages: [
        {
          id: "msg-running",
          role: "bot",
          sender: "Bob",
          text: "working...",
          createdAt: IsoDateTime.make("2026-12-30T00:00:00.000Z"),
          status: "running",
        },
      ],
    });
    const registry = setup([bot], { providers });

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <BotsSettingsPanel />
        </ToastProvider>
      </RegistryContext.Provider>,
    );

    const primaryChip = screen.container.querySelector<HTMLButtonElement>(
      '[data-bot-model-chip="primary"]',
    )!;
    await userEvent.click(primaryChip);

    // Change effort level inline to High.
    await userEvent.click(page.getByRole("radio", { name: "High" }));
    expect(state.bulkUpdateBotModels).toHaveBeenCalledWith({
      environmentId,
      input: {
        botIds: [bot.id],
        primaryModel: "codex::gpt-6.3-astra",
        primaryModelOptions: [{ id: "reasoningEffort", value: "high" }],
      },
    });
    expect(state.setPaused).not.toHaveBeenCalled();
    await expect.element(page.getByText(/将在下次回复或新任务生效/)).toBeVisible();

    // Switch to a plain model -> clears stale effort option immediately.
    state.bulkUpdateBotModels.mockClear();
    await userEvent.click(page.getByRole("option", { name: /GPT Plain/ }));
    expect(state.bulkUpdateBotModels).toHaveBeenCalledWith({
      environmentId,
      input: {
        botIds: [bot.id],
        primaryModel: "codex::gpt-plain",
        primaryModelOptions: null,
      },
    });
    expect(primaryChip.textContent).toContain("gpt-plain");
    expect(primaryChip.textContent).not.toContain("(High)");
    expect(primaryChip.textContent).not.toContain("(Medium)");

    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();

    // Sync server snapshot and verify failure rollback on fallback clear.
    const syncedBot = makeBot({
      ...bot,
      primaryModel: "codex::gpt-plain",
      primaryModelOptions: undefined,
      fallbackModel: "antigravity::gemini-helium",
    });
    await act(() => {
      registry.set(state.botsAtom, AsyncResult.success({ bots: [syncedBot], dispatches: [] }));
    });

    state.bulkUpdateBotModels.mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new Error("网络超时")),
    } as never);

    const fallbackChip = screen.container.querySelector<HTMLButtonElement>(
      '[data-bot-model-chip="fallback"]',
    )!;
    await userEvent.click(fallbackChip);
    await userEvent.click(page.getByRole("button", { name: "清空备用模型" }));

    await vi.waitFor(() => {
      expect(fallbackChip.textContent).toContain("gemini-helium");
    });
    await expect.element(page.getByText(/保存失败/)).toBeVisible();
  });

  it("wraps inline model chips cleanly in narrow viewports without clipping row controls", async () => {
    const providers = makeTestProviders();
    const bots = [
      makeBot({
        id: "wrap",
        name: "Bob",
        roleTitle: "数据开发",
        paused: false,
        primaryModel: "codex::gpt-6.3-astra",
        primaryModelOptions: [{ id: "reasoningEffort", value: "medium" }],
        fallbackModel: "antigravity::gemini-helium",
        reflectionModel: "custom-ep::qwen-coder",
      }),
    ];
    const registry = setup(bots, { providers });

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <div className="w-105">
            <BotsSettingsPanel />
          </div>
        </ToastProvider>
      </RegistryContext.Provider>,
    );

    const row = screen.container.querySelector<HTMLElement>('[data-slot="settings-row"]')!;
    const chips = Array.from(row.querySelectorAll<HTMLButtonElement>("[data-bot-model-chip]"));
    expect(chips).toHaveLength(3);
    const rowRect = row.getBoundingClientRect();
    for (const chip of chips) {
      const rect = chip.getBoundingClientRect();
      expect(rect.right).toBeLessThanOrEqual(rowRect.right + 1);
    }
    const editBtn = screen.getByRole("button", { name: "编辑" });
    const editRect = editBtn.element().getBoundingClientRect();
    expect(editRect.right).toBeLessThanOrEqual(rowRect.right + 1);
    expect(editRect.width).toBeGreaterThan(0);
  });

  it("keeps inline model chips and BotEditorDialog synchronized on the same bot snapshot", async () => {
    const providers = makeTestProviders();
    const initialBot = makeBot({
      id: "sync",
      name: "Daisy",
      paused: false,
      primaryModel: "codex::gpt-6.3-astra",
      primaryModelOptions: [{ id: "reasoningEffort", value: "medium" }],
    });
    const registry = setup([initialBot], { providers });

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <BotsSettingsPanel />
        </ToastProvider>
      </RegistryContext.Provider>,
    );

    const primaryChip = screen.container.querySelector<HTMLButtonElement>(
      '[data-bot-model-chip="primary"]',
    )!;
    await userEvent.click(primaryChip);
    await userEvent.click(page.getByRole("radio", { name: "High" }));
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("radio", { name: "High" })).not.toBeInTheDocument();

    const updatedBot = makeBot({
      ...initialBot,
      primaryModel: "codex::gpt-6.3-astra",
      primaryModelOptions: [{ id: "reasoningEffort", value: "high" }],
    });
    await act(() => {
      registry.set(state.botsAtom, AsyncResult.success({ bots: [updatedBot], dispatches: [] }));
    });

    await userEvent.click(screen.getByRole("button", { name: "编辑" }));
    await expect.element(page.getByRole("heading", { name: "编辑数字员工 Bot" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /GPT-6\.3 Astra.*High/ })).toBeVisible();
  });

  it("shows lightning bolt and speed tier in tooltip for priority serviceTier and explains unsupported Fast in footer", async () => {
    const now = "2026-12-30T00:00:00.000Z";
    const providers: ServerProvider[] = [
      {
        instanceId: ProviderInstanceId.make("codex"),
        driver: ProviderDriverKind.make("codex"),
        enabled: true,
        installed: true,
        version: "1.0.0",
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: now,
        slashCommands: [],
        skills: [],
        models: [
          {
            slug: "gpt-priority",
            name: "GPT Priority",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "reasoningEffort",
                  label: "Reasoning",
                  type: "select",
                  options: [{ id: "high", label: "High", isDefault: true }],
                },
                {
                  id: "serviceTier",
                  label: "Service Tier",
                  type: "select",
                  options: [
                    { id: "default", label: "Standard" },
                    { id: "priority", label: "Fast" },
                  ],
                },
              ],
            },
          },
          {
            slug: "gpt-plain",
            name: "GPT Plain",
            isCustom: false,
            capabilities: { optionDescriptors: [] },
          },
        ],
      },
    ];
    const bot = makeBot({
      id: "prio",
      name: "PriorityBot",
      paused: false,
      primaryModel: "codex::gpt-priority",
      primaryModelOptions: [
        { id: "reasoningEffort", value: "high" },
        { id: "serviceTier", value: "priority" },
      ],
    });
    const registry = setup([bot], { providers });

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <BotsSettingsPanel />
        </ToastProvider>
      </RegistryContext.Provider>,
    );

    const chip = screen.container.querySelector<HTMLButtonElement>(
      '[data-bot-model-chip="primary"]',
    )!;
    expect(chip.querySelector("svg.lucide-zap")).not.toBeNull();
    expect(chip.getAttribute("aria-label")).toContain("Fast");

    await userEvent.hover(chip.querySelector("span.truncate")!);
    await vi.waitFor(() => {
      const popup = document.querySelector('[data-slot="tooltip-popup"]');
      expect(popup?.textContent).toContain("Fast");
    });

    await userEvent.click(chip);
    await userEvent.click(page.getByRole("option", { name: /GPT Plain/ }));
    await expect.element(page.getByText(/当前模型不支持加速|Fast not supported/)).toBeVisible();
  });
});
