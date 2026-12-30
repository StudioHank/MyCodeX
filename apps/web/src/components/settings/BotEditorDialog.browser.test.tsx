import "~/index.css";

import {
  BotId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const upsertBotSpy = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success" as const, value: { updatedCount: 1 } })),
);
const mockProviders = vi.hoisted(() => vi.fn<() => ServerProvider[]>(() => []));

vi.mock("../../hooks/useSettings", async (original) => ({
  ...(await original()),
  useEnvironmentSettings: () => ({ ...DEFAULT_UNIFIED_SETTINGS, effortDisplay: "label" as const }),
}));

vi.mock("../../state/environments", async (original) => ({
  ...(await original()),
  useEnvironmentProviders: () => {
    const providers = mockProviders();
    return providers.length > 0
      ? new Map([[EnvironmentId.make("env-test"), providers]])
      : new Map();
  },
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => upsertBotSpy,
}));

import { BotBulkModelsDialog } from "./BotBulkModelsDialog";
import { BotEditorDialog } from "./BotEditorDialog";

async function createSampleImageFile(
  width: number,
  height: number,
  name = "avatar.png",
  type = "image/png",
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#0f766e";
  ctx.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((result) => resolve(result!), type),
  );
  return new File([blob], name, { type });
}

describe("BotBulkModelsDialog", () => {
  it("only sends selected bots and explicitly changed fields", async () => {
    upsertBotSpy.mockClear();
    const environmentId = EnvironmentId.make("env-test");
    const bots = ["Alpha", "Beta"].map((name) => ({
      id: BotId.make(name),
      name,
      avatarColor: "blue",
      soul: "",
      primaryModel: "old",
      fallbackModel: "backup",
      reflectionModel: "review",
      paused: name === "Beta",
      workspaceDir: "/test",
      knowledgeFiles: [],
      triggers: [],
      memories: [],
      messages: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }));
    const onClose = vi.fn();
    await using _screen = await render(
      <BotBulkModelsDialog environmentId={environmentId} bots={bots} onClose={onClose} />,
    );
    await expect.element(page.getByRole("heading", { name: "批量配置模型" })).toBeVisible();
    await expect
      .element(page.getByText("主模型 old · 备用 backup · 反思 review").first())
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "应用到 2 个 Bot" })).toBeDisabled();
    await page.getByRole("checkbox", { name: /Beta/ }).click();
    const fallbackModel = page.getByRole("combobox", { name: "撞限额备用模型" });
    await expect.element(fallbackModel.getByRole("option", { name: "清空" })).toBeInTheDocument();
    await fallbackModel.selectOptions("clear");
    await page.getByRole("button", { name: "应用到 1 个 Bot" }).click();
    expect(upsertBotSpy).toHaveBeenCalledWith({
      environmentId,
      input: { botIds: [BotId.make("Alpha")], fallbackModel: null },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("configures thinking level and fast mode for all three slots, clears stale options on model switch, and summarizes saved options", async () => {
    upsertBotSpy.mockClear();
    const environmentId = EnvironmentId.make("env-test");
    const codexId = ProviderInstanceId.make("codex");
    const now = IsoDateTime.make("2026-12-29T00:00:00.000Z");
    mockProviders.mockReturnValue([
      {
        instanceId: codexId,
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
            slug: "gpt-5.4",
            name: "GPT-5.4",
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
    ]);
    const bots = [
      {
        id: BotId.make("Alpha"),
        name: "Alpha",
        avatarColor: "blue",
        soul: "",
        primaryModel: `${codexId}::gpt-5.4`,
        primaryModelOptions: [
          { id: "reasoningEffort", value: "high" },
          { id: "serviceTier", value: "fast" },
        ],
        fallbackModel: `${codexId}::gpt-5.4`,
        fallbackModelOptions: [{ id: "reasoningEffort", value: "medium" }],
        reflectionModel: `${codexId}::gpt-5.4`,
        reflectionModelOptions: [{ id: "reasoningEffort", value: "low" }],
        paused: false,
        workspaceDir: "/test",
        knowledgeFiles: [],
        triggers: [],
        memories: [],
        messages: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    const onClose = vi.fn();
    try {
      await using _screen = await render(
        <BotBulkModelsDialog environmentId={environmentId} bots={bots} onClose={onClose} />,
      );

      // BotModelSummary exposes saved effort & fast status for primary / fallback / reflection.
      await expect.element(page.getByText("High").first()).toBeVisible();
      await expect.element(page.getByText("Medium").first()).toBeVisible();
      await expect.element(page.getByText("Low").first()).toBeVisible();
      expect(document.querySelector("svg.lucide-zap")).not.toBeNull();

      // Configure all three slots with unified composer model picker.
      await page.getByRole("combobox", { name: "主执行模型" }).selectOptions("set");
      await page.getByRole("combobox", { name: "撞限额备用模型" }).selectOptions("set");
      await page.getByRole("combobox", { name: "反思模型" }).selectOptions("set");

      const triggers = page.getByRole("button", { name: /GPT-5\.4/ }).all();
      expect(triggers.length).toBe(3);

      // Primary: High + Fast; then verify switching to plain clears options and hides footer.
      await userEvent.click(triggers[0]!);
      expect(document.querySelector("[data-composer-permissions-trigger]")).toBeNull();
      await userEvent.click(page.getByRole("radio", { name: "High" }));
      await userEvent.click(page.getByRole("radio", { name: "Fast" }));
      await userEvent.click(page.getByRole("option", { name: /GPT Plain/ }));
      await expect.element(page.getByRole("radio", { name: "Fast" })).not.toBeInTheDocument();
      // Switch primary back to GPT-5.4 and pick High + Fast.
      await userEvent.click(page.getByRole("option", { name: /GPT-5\.4/ }));
      await userEvent.click(page.getByRole("radio", { name: "High" }));
      await userEvent.click(page.getByRole("radio", { name: "Fast" }));
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("radio", { name: "High" })).not.toBeInTheDocument();

      // Fallback: Medium + Fast.
      await userEvent.click(page.getByRole("button", { name: /GPT-5\.4/ }).nth(1));
      await userEvent.click(page.getByRole("radio", { name: /Medium/ }));
      await userEvent.click(page.getByRole("radio", { name: "Fast" }));
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("radio", { name: /Medium/ })).not.toBeInTheDocument();

      // Reflection: Low.
      await userEvent.click(page.getByRole("button", { name: /GPT-5\.4/ }).nth(2));
      await userEvent.click(page.getByRole("radio", { name: "Low" }));
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("radio", { name: "Low" })).not.toBeInTheDocument();

      await page.getByRole("button", { name: "应用到 1 个 Bot" }).click();
      expect(upsertBotSpy).toHaveBeenCalledWith({
        environmentId,
        input: {
          botIds: [BotId.make("Alpha")],
          primaryModel: `${codexId}::gpt-5.4`,
          primaryModelOptions: expect.arrayContaining([
            { id: "reasoningEffort", value: "high" },
            { id: "serviceTier", value: "fast" },
          ]),
          fallbackModel: `${codexId}::gpt-5.4`,
          fallbackModelOptions: expect.arrayContaining([
            { id: "reasoningEffort", value: "medium" },
            { id: "serviceTier", value: "fast" },
          ]),
          reflectionModel: `${codexId}::gpt-5.4`,
          reflectionModelOptions: expect.arrayContaining([{ id: "reasoningEffort", value: "low" }]),
        },
      });
    } finally {
      mockProviders.mockReturnValue([]);
    }
  });

  it("renders roleTitle badges next to bot names, hides empty values, and truncates long titles with tooltip", async () => {
    const environmentId = EnvironmentId.make("env-test");
    const longRole = "资深跨部门数仓架构与指标治理专家";
    const bots = [
      {
        id: BotId.make("bot_with_role"),
        name: "Ethan",
        roleTitle: "开发工程师",
        avatarColor: "blue",
        soul: "",
        primaryModel: "gpt-5.4",
        paused: false,
        workspaceDir: "/test",
        knowledgeFiles: [],
        triggers: [],
        memories: [],
        messages: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: BotId.make("bot_long_role"),
        name: "Daisy",
        roleTitle: longRole,
        avatarColor: "green",
        soul: "",
        primaryModel: "gpt-5.4",
        paused: true,
        workspaceDir: "/test",
        knowledgeFiles: [],
        triggers: [],
        memories: [],
        messages: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: BotId.make("bot_empty_role"),
        name: "NoRole",
        roleTitle: "   ",
        avatarColor: "gray",
        soul: "",
        primaryModel: "gpt-5.4",
        paused: false,
        workspaceDir: "/test",
        knowledgeFiles: [],
        triggers: [],
        memories: [],
        messages: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: BotId.make("bot_missing_role"),
        name: "Plain",
        avatarColor: "gray",
        soul: "",
        primaryModel: "gpt-5.4",
        paused: false,
        workspaceDir: "/test",
        knowledgeFiles: [],
        triggers: [],
        memories: [],
        messages: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    await using _screen = await render(
      <BotBulkModelsDialog environmentId={environmentId} bots={bots} onClose={vi.fn()} />,
    );

    const badges = Array.from(document.querySelectorAll<HTMLElement>("[data-bot-role-title]"));
    expect(badges).toHaveLength(2);
    expect(badges[0]?.textContent).toBe("开发工程师");
    expect(badges[0]?.className).toContain("border-border/70");
    expect(badges[0]?.className).toContain("bg-card");
    expect(badges[1]?.textContent).toBe(longRole);

    const innerLong = badges[1]!.firstElementChild as HTMLElement;
    expect(innerLong.scrollWidth).toBeGreaterThan(innerLong.clientWidth);

    await userEvent.hover(badges[1]!);
    await vi.waitFor(() => {
      const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
      expect(popup?.textContent).toBe(longRole);
    });
  });
});

describe("BotEditorDialog", () => {
  it("shows selected avatar ring styling and switches between presets", async () => {
    await using _screen = await render(
      <BotEditorDialog environmentId={EnvironmentId.make("env-test")} onClose={() => {}} />,
    );

    const initialsButton = page.getByRole("button", { name: "Name initial" });
    const mascotButton = page.getByRole("button", { name: "Mascot E1" });

    await expect.element(initialsButton).toHaveAttribute("aria-pressed", "true");
    await expect.element(initialsButton).toHaveClass("ring-primary");
    await expect.element(mascotButton).toHaveAttribute("aria-pressed", "false");

    await mascotButton.click();

    await expect.element(mascotButton).toHaveAttribute("aria-pressed", "true");
    await expect.element(mascotButton).toHaveClass("ring-primary");
    await expect.element(initialsButton).toHaveAttribute("aria-pressed", "false");
  });

  it("validates unsupported formats and oversized files before opening the cropper", async () => {
    await using _screen = await render(
      <BotEditorDialog environmentId={EnvironmentId.make("env-test")} onClose={() => {}} />,
    );

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const invalidFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    await userEvent.upload(fileInput, invalidFile);

    await expect.element(page.getByText("仅支持 PNG、JPG、WebP 或 GIF 格式的图片。")).toBeVisible();

    const oversizedFile = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "huge.png", {
      type: "image/png",
    });
    await userEvent.upload(fileInput, oversizedFile);

    await expect.element(page.getByText("图片大小不能超过 5 MB。")).toBeVisible();
  });

  it("crops an uploaded image, inserts it after initials, supports delete, and submits it", async () => {
    upsertBotSpy.mockClear();
    const onClose = vi.fn();

    await using _screen = await render(
      <BotEditorDialog environmentId={EnvironmentId.make("env-test")} onClose={onClose} />,
    );

    await userEvent.fill(page.getByLabelText("Bot 名称"), "Alice");
    await userEvent.fill(page.getByPlaceholder("输入模型名（如 claude-sonnet）"), "gpt-5.4");

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const imageFile = await createSampleImageFile(120, 80);
    await userEvent.upload(fileInput, imageFile);

    await expect.element(page.getByRole("heading", { name: "裁剪头像" })).toBeVisible();
    const confirmCropButton = page.getByRole("button", { name: "确定" });
    await expect.element(confirmCropButton).toBeEnabled();
    await confirmCropButton.click();

    await expect.element(page.getByRole("heading", { name: "裁剪头像" })).not.toBeInTheDocument();

    const customAvatarButton = page.getByRole("button", { name: "自定义头像" });
    await expect.element(customAvatarButton).toHaveAttribute("aria-pressed", "true");
    const customImg = customAvatarButton.element().querySelector("img");
    expect(customImg?.getAttribute("src")).toMatch(/^data:image\/(?:webp|png);base64,/);

    // Verify order: initials -> custom avatar -> mascots
    const avatarButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>("fieldset button[aria-pressed]"),
    );
    expect(avatarButtons[0]?.getAttribute("aria-label")).toBe("Name initial");
    expect(avatarButtons[1]?.getAttribute("aria-label")).toBe("自定义头像");

    // Hover custom avatar to reveal actions, then delete -> falls back to initials
    await customAvatarButton.hover();
    const deleteButton = page.getByRole("button", { name: "删除自定义头像" });
    await expect.element(deleteButton).toBeVisible();
    await deleteButton.click();
    await expect.element(customAvatarButton).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Name initial" }))
      .toHaveAttribute("aria-pressed", "true");

    // Upload again, switch to a mascot, hover and delete custom avatar -> mascot stays selected
    const replacementFile = await createSampleImageFile(80, 80, "second.png");
    await userEvent.upload(fileInput, replacementFile);
    await expect.element(confirmCropButton).toBeEnabled();
    await confirmCropButton.click();
    await expect.element(customAvatarButton).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Mascot E1" }).click();
    await customAvatarButton.hover();
    await page.getByRole("button", { name: "删除自定义头像" }).click();
    await expect
      .element(page.getByRole("button", { name: "Mascot E1" }))
      .toHaveAttribute("aria-pressed", "true");

    // Upload one last time and save
    const finalFile = await createSampleImageFile(100, 100, "final.png");
    await userEvent.upload(fileInput, finalFile);
    await expect.element(confirmCropButton).toBeEnabled();
    await confirmCropButton.click();

    await page.getByRole("button", { name: "创建 Bot" }).click();
    expect(upsertBotSpy).toHaveBeenCalledTimes(1);
    expect(upsertBotSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          name: "Alice",
          avatar: expect.stringMatching(/^data:image\/(?:webp|png);base64,/),
        }),
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("edits effort and fast mode for primary, fallback, and reflection models in BotEditorDialog", async () => {
    upsertBotSpy.mockClear();
    const environmentId = EnvironmentId.make("env-test");
    const codexId = ProviderInstanceId.make("codex");
    const now = IsoDateTime.make("2026-12-29T00:00:00.000Z");
    mockProviders.mockReturnValue([
      {
        instanceId: codexId,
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
            slug: "gpt-5.4",
            name: "GPT-5.4",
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
    ]);
    const initial = {
      id: BotId.make("bot_edit_opts"),
      name: "Bob",
      avatarColor: "blue",
      soul: "开发",
      primaryModel: `${codexId}::gpt-5.4`,
      primaryModelOptions: [{ id: "reasoningEffort", value: "high" }],
      fallbackModel: `${codexId}::gpt-5.4`,
      fallbackModelOptions: [
        { id: "reasoningEffort", value: "medium" },
        { id: "serviceTier", value: "fast" },
      ],
      reflectionModel: `${codexId}::gpt-5.4`,
      reflectionModelOptions: [{ id: "reasoningEffort", value: "low" }],
      paused: false,
      workspaceDir: "/test",
      knowledgeFiles: [],
      triggers: [],
      memories: [],
      messages: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const onClose = vi.fn();
    try {
      await using _screen = await render(
        <BotEditorDialog environmentId={environmentId} initial={initial} onClose={onClose} />,
      );

      // Update fallback to Low + Fast, and switch reflection to plain (clearing options).
      await userEvent.click(page.getByRole("button", { name: /GPT-5\.4/ }).nth(1));
      await userEvent.click(page.getByRole("radio", { name: "Low" }));
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("radio", { name: "Low" })).not.toBeInTheDocument();

      await userEvent.click(page.getByRole("button", { name: /GPT-5\.4/ }).nth(2));
      await userEvent.click(page.getByRole("option", { name: /GPT Plain/ }));
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();

      await page.getByRole("button", { name: "保存修改" }).click();
      expect(upsertBotSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          environmentId,
          input: expect.objectContaining({
            id: initial.id,
            primaryModel: `${codexId}::gpt-5.4`,
            primaryModelOptions: [{ id: "reasoningEffort", value: "high" }],
            fallbackModel: `${codexId}::gpt-5.4`,
            fallbackModelOptions: expect.arrayContaining([
              { id: "reasoningEffort", value: "low" },
              { id: "serviceTier", value: "fast" },
            ]),
            reflectionModel: `${codexId}::gpt-plain`,
            reflectionModelOptions: null,
          }),
        }),
      );
    } finally {
      mockProviders.mockReturnValue([]);
    }
  });

  it("supports setting roleTitle on create, updating it on edit, and sending null when cleared", async () => {
    upsertBotSpy.mockClear();
    const environmentId = EnvironmentId.make("env-test");
    const onClose = vi.fn();

    await using screen = await render(
      <BotEditorDialog environmentId={environmentId} onClose={onClose} />,
    );

    await userEvent.fill(page.getByLabelText("Bot 名称"), "Alam");
    await userEvent.fill(page.getByLabelText("角色头衔（可选）"), "  MX产品经理  ");
    await userEvent.fill(page.getByPlaceholder("输入模型名（如 claude-sonnet）"), "gpt-5.4");
    await page.getByRole("button", { name: "创建 Bot" }).click();

    expect(upsertBotSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        input: expect.objectContaining({
          name: "Alam",
          roleTitle: "MX产品经理",
        }),
      }),
    );

    upsertBotSpy.mockClear();
    const existing = {
      id: BotId.make("bot_role_edit"),
      name: "Ethan",
      roleTitle: "开发工程师",
      avatarColor: "blue",
      soul: "研发与测试",
      primaryModel: "gpt-5.4",
      paused: false,
      workspaceDir: "/test",
      knowledgeFiles: [],
      triggers: [],
      memories: [],
      messages: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await screen.rerender(
      <BotEditorDialog
        key="edit-update"
        environmentId={environmentId}
        initial={existing}
        onClose={onClose}
      />,
    );
    const roleInput = page.getByLabelText("角色头衔（可选）");
    await expect.element(roleInput).toHaveValue("开发工程师");
    await userEvent.clear(roleInput);
    await userEvent.fill(roleInput, "全栈研发");
    await page.getByRole("button", { name: "保存修改" }).click();

    expect(upsertBotSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        input: expect.objectContaining({
          id: existing.id,
          roleTitle: "全栈研发",
        }),
      }),
    );

    upsertBotSpy.mockClear();
    await screen.rerender(
      <BotEditorDialog
        key="edit-clear"
        environmentId={environmentId}
        initial={existing}
        onClose={onClose}
      />,
    );
    const clearRoleInput = page.getByLabelText("角色头衔（可选）");
    await userEvent.clear(clearRoleInput);
    await userEvent.fill(clearRoleInput, "   ");
    await page.getByRole("button", { name: "保存修改" }).click();

    expect(upsertBotSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        input: expect.objectContaining({
          id: existing.id,
          roleTitle: null,
        }),
      }),
    );
  });
});
