import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import {
  BotId,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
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
  upsertBot: vi.fn(async (_arg: unknown) => ({ _tag: "Success" as const, value: {} })),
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
  useEnvironmentProviders: () => new Map(),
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
      clearBotEvolvedSoul: clearEvolvedSoulCmd,
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: (...args: never[]) => unknown) => cmd,
}));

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

function setup(bots: ReadonlyArray<BotRecord>) {
  state.upsertBot.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.setPaused.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.deleteBot.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  state.botsAtom = Atom.make<
    AsyncResult.AsyncResult<{
      readonly bots: ReadonlyArray<BotRecord>;
      readonly dispatches: ReadonlyArray<BotDispatchRequest>;
    }>
  >(AsyncResult.success({ bots, dispatches: [] }));
  state.permissionAtom = Atom.make(true);
  state.settingsAtom = Atom.make(DEFAULT_SERVER_SETTINGS);
  return AtomRegistry.make();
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
});
