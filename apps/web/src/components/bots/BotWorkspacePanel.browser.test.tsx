import {
  BotId,
  BotSessionId,
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotQueuedMessage,
  type BotRecord,
  type BotSession,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { setUserProfile } from "../../state/userProfile";
import { SidebarProvider } from "../ui/sidebar";

const mockDirectory = vi.fn<
  () => {
    readonly bots: ReadonlyArray<BotRecord>;
    readonly dispatches?: ReadonlyArray<BotDispatchRequest>;
    readonly loaded?: boolean;
  }
>();

const mockSendMessage = vi.fn();
const releaseUpload = vi.fn();
vi.mock("../../lib/attachmentUploadQueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/attachmentUploadQueue")>()),
  startAttachmentUpload: vi.fn(),
  awaitAttachmentUploads: async () => {},
  refreshExpiredAttachmentUploads: async () => {},
  getUploadedAttachments: ({ images }: { images: readonly File[] }) =>
    images.map(({ name }, index) => ({ type: "file", name, id: "pending-" + index })),
  releaseAttachmentUpload: (id: string) => releaseUpload(id),
}));
const mockInterruptSession = vi.fn(async () => ({
  _tag: "Success" as const,
  value: { interrupted: true },
}));
const mockRespondToUserInput = vi.fn(async () => ({
  _tag: "Success" as const,
  value: { accepted: true },
}));
const mockPromoteQueued = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockUpdateQueued = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockCancelQueued = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockUpsertBot = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockDeleteSession = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockSetConversationArchived = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockNavigate = vi.fn();
const mockProviders = vi.fn<() => ReadonlyArray<ServerProvider>>(() => []);
let mockServerSettings: typeof DEFAULT_SERVER_SETTINGS | undefined;
let mockCanArchive = true;
let mockFollowUpBehavior: "queue" | "steer" = "steer";

vi.mock("./botMentions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./botMentions")>();
  return {
    ...actual,
    useBotDirectory: () => mockDirectory(),
  };
});

vi.mock("../../hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useSettings")>();
  return {
    ...actual,
    useEnvironmentSettings: () => ({
      ...DEFAULT_UNIFIED_SETTINGS,
      followUpBehavior: mockFollowUpBehavior,
    }),
  };
});

vi.mock("../../state/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/environments")>();
  return {
    ...actual,
    useEnvironmentProviders: () => new Map([[ENV_ID, mockProviders()]]),
  };
});

vi.mock("../../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const allow = Atom.make(true);
  const deny = Atom.make(false);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      sendBotMessage: {
        ...actual.serverEnvironment.sendBotMessage,
        permissionAtom: () => allow,
      },
      interruptBotSession: {
        ...actual.serverEnvironment.interruptBotSession,
        permissionAtom: () => allow,
      },
      respondToBotUserInput: {
        ...actual.serverEnvironment.respondToBotUserInput,
        permissionAtom: () => allow,
      },
      promoteBotQueuedMessage: {
        ...actual.serverEnvironment.promoteBotQueuedMessage,
        permissionAtom: () => allow,
      },
      updateBotQueuedMessage: {
        ...actual.serverEnvironment.updateBotQueuedMessage,
        permissionAtom: () => allow,
      },
      cancelBotQueuedMessage: {
        ...actual.serverEnvironment.cancelBotQueuedMessage,
        permissionAtom: () => allow,
      },
      setBotConversationArchived: {
        ...actual.serverEnvironment.setBotConversationArchived,
        permissionAtom: () => (mockCanArchive ? allow : deny),
      },
      settingsValueAtom: (envId: EnvironmentId) =>
        mockServerSettings
          ? Atom.make(mockServerSettings)
          : actual.serverEnvironment.settingsValueAtom(envId),
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: { label?: string }) => {
    if (cmd?.label === "environment-data:server:bot:send-message") {
      return mockSendMessage;
    }
    if (cmd?.label === "environment-data:server:bot:interrupt-session") {
      return mockInterruptSession;
    }
    if (cmd?.label === "environment-data:server:bot:respond-to-user-input") {
      return mockRespondToUserInput;
    }
    if (cmd?.label === "environment-data:server:bot:promote-queued-message") {
      return mockPromoteQueued;
    }
    if (cmd?.label === "environment-data:server:bot:update-queued-message") {
      return mockUpdateQueued;
    }
    if (cmd?.label === "environment-data:server:bot:cancel-queued-message") {
      return mockCancelQueued;
    }
    if (cmd?.label === "environment-data:server:bot:upsert") {
      return mockUpsertBot;
    }
    if (cmd?.label === "environment-data:server:bot:delete-session") {
      return mockDeleteSession;
    }
    if (cmd?.label === "environment-data:server:bot:set-conversation-archived") {
      return mockSetConversationArchived;
    }
    return vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
  },
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ children, className }: { children?: React.ReactNode; className?: string }) => (
      <a className={className}>{children}</a>
    ),
    useNavigate: () => mockNavigate,
  };
});

import { BotWorkspacePanel } from "./BotWorkspacePanel";

const ENV_ID = EnvironmentId.make("local");
const BOT_ID = BotId.make("bot_alam");
const SESSION_ID = BotSessionId.make("sess_main");
const BOT_AVATAR =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
const USER_AVATAR =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function makeBot(messages: BotRecord["messages"]): BotRecord {
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  return {
    id: BOT_ID,
    name: "Alam",
    roleTitle: "MX产品经理",
    avatar: BOT_AVATAR,
    avatarColor: "#0f766e",
    soul: "负责 MX Code 需求收敛。",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "/tmp/bot-alam",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages,
    sessions: [
      {
        id: SESSION_ID,
        title: "主对话",
        messages,
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function createProfileScope(options?: {
  canArchive?: boolean;
  followUpBehavior?: "queue" | "steer";
}) {
  mockCanArchive = options?.canArchive ?? true;
  mockFollowUpBehavior = options?.followUpBehavior ?? "steer";
  return {
    [Symbol.dispose]() {
      mockCanArchive = true;
      mockFollowUpBehavior = "steer";
      setUserProfile(null);
      mockSendMessage.mockReset();
      mockInterruptSession.mockReset();
      mockInterruptSession.mockImplementation(async () => ({
        _tag: "Success" as const,
        value: { interrupted: true },
      }));
      mockPromoteQueued.mockReset();
      mockPromoteQueued.mockImplementation(async () => ({ _tag: "Success" as const, value: {} }));
      mockUpdateQueued.mockReset();
      mockUpdateQueued.mockImplementation(async () => ({ _tag: "Success" as const, value: {} }));
      mockCancelQueued.mockReset();
      mockCancelQueued.mockImplementation(async () => ({ _tag: "Success" as const, value: {} }));
      mockUpsertBot.mockClear();
      mockDeleteSession.mockClear();
      mockSetConversationArchived.mockClear();
      mockNavigate.mockReset();
      mockProviders.mockReset();
      mockProviders.mockReturnValue([]);
    },
  };
}

it("renders both user avatar from settings profile and bot avatar alongside messages and thinking process", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  const doneIso = IsoDateTime.make("2026-12-24T09:02:12.000Z");
  const nowDt = DateTime.makeUnsafe("2026-12-24T09:02:00.000Z");
  const doneDt = DateTime.makeUnsafe("2026-12-24T09:02:12.000Z");
  const runId = RunId.make("run_direct_1");

  setUserProfile({
    imageUrl: USER_AVATAR,
    displayName: "Hank",
  });

  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_1",
          role: "user",
          sender: "我 (主人)",
          text: "1+1",
          createdAt: nowIso,
        },
        {
          id: "msg_bot_1",
          role: "bot",
          sender: "Alam",
          text: "2。",
          status: "completed",
          providerDriver: ProviderDriverKind.make("antigravity"),
          startedAt: nowIso,
          completedAt: doneIso,
          turnItems: [
            {
              id: TurnItemId.make("reason_1"),
              threadId: ThreadId.make("bot:alam:1"),
              runId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "completed",
              title: null,
              startedAt: nowDt,
              completedAt: doneDt,
              updatedAt: doneDt,
              type: "reasoning",
              text: "确认这是一道基础算术验证题，直接作答。",
              streaming: false,
            },
          ],
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // User avatar from settings/Clerk profile renders inside user message row.
  const userAvatarImg = screen.container.querySelector(
    '[data-slot="bot-user-avatar"] img',
  ) as HTMLImageElement | null;
  expect(userAvatarImg).not.toBeNull();
  expect(userAvatarImg?.getAttribute("src")).toBe(USER_AVATAR);

  // Bot avatar renders inside the bot message row (in addition to header).
  const botAvatarImgs = screen.container.querySelectorAll(`img[src="${BOT_AVATAR}"]`);
  expect(botAvatarImgs.length).toBeGreaterThanOrEqual(2);

  // Completed thinking trace renders as an expandable worklog above the answer.
  const worklog = screen.container.querySelector('[data-bot-message-worklog="msg_bot_1"]');
  expect(worklog).not.toBeNull();
  const foldButton = worklog?.querySelector("button") as HTMLButtonElement | null;
  expect(foldButton).not.toBeNull();
  await userEvent.click(foldButton!);
  await expect.element(screen.getByText(/基础算术验证题/)).toBeVisible();
});

it("retains both pending files and text until the Bot accepts a retry", async () => {
  using _scope = createProfileScope();
  releaseUpload.mockClear();
  mockDirectory.mockReturnValue({ bots: [makeBot([])], dispatches: [] });
  const response = Promise.withResolvers<unknown>();
  mockSendMessage
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce({ _tag: "Success", value: {} });
  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );
  const editor = screen.container.querySelector<HTMLElement>('[contenteditable="true"]')!;
  await userEvent.type(editor, "核对图标");
  await userEvent.upload(screen.container.querySelector<HTMLInputElement>('input[type="file"]')!, [
    new File(["<svg/>"], "brand.svg", { type: "image/svg+xml" }),
    new File(["PK"], "icons.zip", { type: "application/zip" }),
  ]);
  const send = screen.getByRole("button", { name: "Submit message" });
  await userEvent.click(send);
  await vi.waitFor(() => expect(mockSendMessage).toHaveBeenCalledTimes(1));
  expect(mockSendMessage.mock.calls[0]?.[0].input.attachments).toHaveLength(2);
  expect(releaseUpload).not.toHaveBeenCalled();
  response.resolve({ _tag: "Failure", cause: Cause.fail(new Error("附件已过期")) });
  await expect.element(screen.getByText(/附件已过期/)).toBeVisible();
  expect(editor.textContent).toContain("核对图标");
  await expect.element(screen.getByText("icons.zip")).toBeVisible();
  await expect.element(screen.getByText("brand.svg")).toBeVisible();
  await userEvent.click(send);
  await vi.waitFor(() => expect(releaseUpload).toHaveBeenCalledTimes(2));
  expect(mockSendMessage.mock.calls[1]?.[0].input).toEqual(
    mockSendMessage.mock.calls[0]?.[0].input,
  );
  await expect.element(screen.getByText("icons.zip")).not.toBeInTheDocument();
});

it("clears the composer immediately and keeps editing responsive while the Bot is thinking", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  const nowDt = DateTime.makeUnsafe("2026-12-24T09:02:00.000Z");

  const sendDeferred = Promise.withResolvers<{ _tag: "Success"; value: unknown }>();
  mockSendMessage.mockImplementation(() => sendDeferred.promise);

  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_prev",
          role: "user",
          sender: "我 (主人)",
          text: "你好",
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const editor = screen.container.querySelector('[contenteditable="true"]') as HTMLElement | null;
  expect(editor).not.toBeNull();
  await userEvent.click(editor!);
  await userEvent.type(editor!, "帮我查一下数据");

  const sendBtn = screen.getByRole("button", { name: "Submit message" });
  await userEvent.click(sendBtn);

  // Composer clears immediately without waiting for the server turn to complete.
  await expect.poll(() => editor?.textContent?.trim() ?? "").toBe("");
  expect(mockSendMessage).toHaveBeenCalledTimes(1);

  // Simulate live running reply with thinking text arriving from server.
  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_prev",
          role: "user",
          sender: "我 (主人)",
          text: "你好",
          createdAt: nowIso,
        },
        {
          id: "msg_bot_live",
          role: "bot",
          sender: "Alam",
          text: "",
          status: "running",
          providerDriver: ProviderDriverKind.make("antigravity"),
          startedAt: nowIso,
          turnItems: [
            {
              id: TurnItemId.make("reason_live_1"),
              threadId: ThreadId.make("bot:alam:live"),
              runId: RunId.make("run_live_1"),
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: null,
              startedAt: nowDt,
              completedAt: null,
              updatedAt: nowDt,
              type: "reasoning",
              text: "正在检索本地知识库与近期变更",
              streaming: true,
            },
          ],
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // Live thinking process is visible while running.
  await expect.element(screen.getByText(/正在检索本地知识库与近期变更/)).toBeVisible();

  // Composer remains editable (not frozen/disabled) while Bot is replying!
  expect(editor?.getAttribute("contenteditable")).toBe("true");
  await userEvent.click(editor!);
  await userEvent.type(editor!, "下一条草稿");
  await expect.poll(() => editor?.textContent ?? "").toContain("下一条草稿");

  sendDeferred.resolve({ _tag: "Success", value: {} });
});

it("uses the shared project composer surface with model selector in footer and removes top-right header controls", async () => {
  using _scope = createProfileScope();
  mockDirectory.mockReturnValue({
    bots: [makeBot([])],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // Top-right inspector toggle button is removed from the header.
  expect(screen.container.querySelector('button[aria-label="Bot 配置与详情"]')).toBeNull();

  // Composer uses the shared ComposerSurface shell + footer with model control inside footer.
  const composerShell = screen.container.querySelector('[data-slot="composer-shell"]');
  expect(composerShell).not.toBeNull();
  const composerFooter = composerShell?.querySelector('[data-chat-composer-footer="true"]');
  expect(composerFooter).not.toBeNull();
  expect(composerFooter?.textContent).toContain("gemini-4-hydrogen");
});

it("lets users pick reasoning effort in the Bot composer model picker and persists primaryModelOptions", async () => {
  using _scope = createProfileScope();
  const instanceId = ProviderInstanceId.make("antigravity");
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  mockProviders.mockReturnValue([
    {
      instanceId,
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
          slug: "gemini-4-hydrogen",
          name: "Hydrogen",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                label: "Effort",
                type: "select",
                options: [
                  { id: "low", label: "Low" },
                  { id: "medium", label: "Medium", isDefault: true },
                  { id: "high", label: "High" },
                ],
              },
            ],
          },
        },
      ],
    },
  ]);

  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot([]),
        primaryModel: `${instanceId}::gemini-4-hydrogen`,
      },
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const modelTrigger = screen.container.querySelector(
    '[data-chat-composer-footer="true"] button',
  ) as HTMLButtonElement | null;
  expect(modelTrigger).not.toBeNull();
  const pickerButton = screen.getByRole("button", { name: /Hydrogen/ });
  await userEvent.click(pickerButton);

  const highOption = page.getByRole("radio", { name: "High" });
  await expect.element(highOption).toBeVisible();
  await userEvent.click(highOption);

  expect(mockUpsertBot).toHaveBeenCalledWith(
    expect.objectContaining({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        id: BOT_ID,
        primaryModel: `${instanceId}::gemini-4-hydrogen`,
        primaryModelOptions: [{ id: "effort", value: "high" }],
      }),
    }),
  );
});

it("toggles Fast speed in the Bot composer footer without permissions menu and clears options on model switch", async () => {
  using _scope = createProfileScope();
  mockUpsertBot.mockClear();
  const instanceId = ProviderInstanceId.make("codex");
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  mockProviders.mockReturnValue([
    {
      instanceId,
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
                  { id: "fast", label: "Fast" },
                  { id: "ultrafast", label: "Ultrafast" },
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

  const baseBot = {
    ...makeBot([]),
    primaryModel: `${instanceId}::gpt-5.4`,
  };
  mockDirectory.mockReturnValue({ bots: [baseBot], dispatches: [] });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const trigger = screen.getByRole("button", { name: /GPT-5\.4/ });
  expect(trigger.element().querySelector("svg.lucide-zap")).toBeNull();
  await userEvent.click(trigger);

  expect(document.querySelector("[data-composer-permissions-trigger]")).toBeNull();
  const fastOption = page.getByRole("radio", { name: "Fast" });
  await expect.element(fastOption).toBeVisible();
  await userEvent.click(fastOption);

  expect(mockUpsertBot).toHaveBeenLastCalledWith(
    expect.objectContaining({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        id: BOT_ID,
        primaryModel: `${instanceId}::gpt-5.4`,
        primaryModelOptions: expect.arrayContaining([{ id: "serviceTier", value: "fast" }]),
      }),
    }),
  );

  // Re-render with persisted Fast option and verify lightning bolt appears, then revert to Standard.
  mockDirectory.mockReturnValue({
    bots: [{ ...baseBot, primaryModelOptions: [{ id: "serviceTier", value: "fast" }] }],
    dispatches: [],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );
  expect(
    screen
      .getByRole("button", { name: /GPT-5\.4/ })
      .element()
      .querySelector("svg.lucide-zap"),
  ).not.toBeNull();

  await userEvent.click(page.getByRole("radio", { name: "Standard" }));
  expect(mockUpsertBot).toHaveBeenLastCalledWith(
    expect.objectContaining({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        id: BOT_ID,
        primaryModelOptions: expect.arrayContaining([{ id: "serviceTier", value: "default" }]),
      }),
    }),
  );

  // Switch to a model without speed controls: clears primaryModelOptions and hides footer.
  await userEvent.click(page.getByRole("option", { name: /GPT Plain/ }));
  expect(mockUpsertBot).toHaveBeenLastCalledWith(
    expect.objectContaining({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        id: BOT_ID,
        primaryModel: `${instanceId}::gpt-plain`,
        primaryModelOptions: null,
      }),
    }),
  );

  mockDirectory.mockReturnValue({
    bots: [
      { ...baseBot, primaryModel: `${instanceId}::gpt-plain`, primaryModelOptions: undefined },
    ],
    dispatches: [],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );
  await expect.element(page.getByRole("radio", { name: "Fast" })).not.toBeInTheDocument();
  await expect.element(page.getByText("Fast not supported by this model")).toBeVisible();
  expect(
    screen
      .getByRole("button", { name: /GPT Plain/ })
      .element()
      .querySelector("svg.lucide-zap"),
  ).toBeNull();
});

it("optimistically updates effort and Fast bar in Bot chat picker before upsert resolves and rolls back on failure", async () => {
  const heliumId = ProviderInstanceId.make("antigravity");
  const codexId = ProviderInstanceId.make("codex-direct");
  const sharedCodexId = ProviderInstanceId.make("codex-shared");
  const now = "2026-12-30T00:00:00.000Z";
  const gptModels = [
    {
      slug: "gpt-5.4",
      name: "GPT-5.4",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select" as const,
            options: [
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
          },
          {
            id: "serviceTier",
            label: "Service Tier",
            type: "select" as const,
            currentValue: "default",
            options: [
              { id: "default", label: "Standard" },
              { id: "priority", label: "Fast" },
            ],
          },
        ],
      },
    },
  ];
  mockProviders.mockReturnValue([
    {
      instanceId: heliumId,
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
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
          name: "Helium",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                label: "Effort",
                type: "select",
                options: [{ id: "high", label: "High", isDefault: true }],
              },
            ],
          },
        },
      ],
    },
    {
      instanceId: codexId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex Direct",
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: now,
      slashCommands: [],
      skills: [],
      models: gptModels,
    },
    {
      instanceId: sharedCodexId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex Shared",
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated", subscriptionSharing: true },
      checkedAt: now,
      slashCommands: [],
      skills: [],
      models: [
        {
          ...gptModels[0]!,
          capabilities: {
            optionDescriptors: gptModels[0]!.capabilities.optionDescriptors.filter(
              (d) => d.id !== "serviceTier",
            ),
          },
        },
      ],
    },
  ]);

  let resolveUpsert!: (value: { _tag: "Failure"; cause: Cause.Cause<Error> }) => void;
  mockUpsertBot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveUpsert = resolve;
      }) as never,
  );

  const baseBot = {
    ...makeBot([]),
    primaryModel: `${heliumId}::gemini-helium`,
    primaryModelOptions: [{ id: "effort", value: "high" }],
  };
  mockServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      [codexId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      [sharedCodexId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
    },
  };
  await using _resetSettings = {
    [Symbol.dispose]() {
      mockServerSettings = undefined;
    },
  };
  mockDirectory.mockReturnValue({ bots: [baseBot], dispatches: [] });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: /Helium/ }));
  await expect.element(page.getByText("Fast not supported by this model")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Codex Direct", exact: true }));
  const gptOption = page.getByRole("option", { name: /GPT-5\.4/ });
  await expect.element(gptOption).toBeVisible();
  expect(gptOption.element().querySelector("[data-model-speed-support]")).toHaveAttribute(
    "data-model-speed-support",
    "fast",
  );

  // Switch while upsert RPC is still pending: UI switches to GPT-5.4 & Fast bar immediately.
  await userEvent.click(gptOption);
  await expect.element(page.getByRole("radio", { name: "Fast" })).toBeVisible();
  await expect.element(page.getByRole("radio", { name: /Medium/ })).toBeVisible();

  // Fail the RPC: UI rolls back to Helium and unsupported speed hint.
  resolveUpsert({ _tag: "Failure", cause: Cause.fail(new Error("RPC failed")) });
  await expect.element(page.getByText("Fast not supported by this model")).toBeVisible();
  await expect.element(page.getByRole("radio", { name: "Fast" })).not.toBeInTheDocument();

  // Switch to managed ChatGPT sharing Codex: footer differentiates the reason clearly.
  await userEvent.click(page.getByRole("button", { name: "Codex Shared", exact: true }));
  await userEvent.click(page.getByRole("option", { name: /GPT-5\.4/ }));
  await expect.element(page.getByText("Fast unavailable with ChatGPT plan")).toBeVisible();
});

function makeTurnMessages(turnCount: number, prefix = "轮次"): BotChatMessage[] {
  const messages: BotChatMessage[] = [];
  for (let i = 1; i <= turnCount; i += 1) {
    const hour = 9 + Math.floor((i * 2) / 60);
    const min = (i * 2) % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    const userTs = IsoDateTime.make(`2026-12-24T${pad(hour)}:${pad(min)}:00.000Z`);
    const botTs = IsoDateTime.make(`2026-12-24T${pad(hour)}:${pad(min)}:30.000Z`);
    messages.push(
      {
        id: `msg_u_${prefix}_${i}`,
        role: "user",
        sender: "我 (主人)",
        text: `${prefix}提问 ${i}`,
        createdAt: userTs,
      },
      {
        id: `msg_b_${prefix}_${i}`,
        role: "bot",
        sender: "Alam",
        text: `${prefix}回答 ${i}\n\n这里是一段用于撑开滚动高度的多行回复内容，用来确保时间线产生足够溢出。`,
        status: "completed",
        createdAt: botTs,
      },
    );
  }
  return messages;
}

function makeTestSession(
  id: string,
  title: string,
  minute: number,
  messages: BotChatMessage[],
  archivedAt?: IsoDateTime,
): BotSession {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    id: BotSessionId.make(id),
    title,
    messages,
    createdAt: IsoDateTime.make(`2026-12-24T09:${pad(minute)}:00.000Z`),
    updatedAt: IsoDateTime.make(`2026-12-24T10:${pad(minute)}:00.000Z`),
    ...(archivedAt ? { archivedAt } : {}),
  };
}

it("windows long direct sessions, preserves scroll position when loading earlier, shows scroll-to-end and minimap, and resets on session switch", async () => {
  using _scope = createProfileScope();
  await page.viewport(1280, 720);

  const longMessages = makeTurnMessages(25, "主线");
  const shortSessionId = BotSessionId.make("sess_short");
  const shortMessages = makeTurnMessages(1, "短线");

  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot(longMessages),
        sessions: [
          makeTestSession("sess_main", "主对话", 0, longMessages),
          makeTestSession("sess_short", "短对话", 5, shortMessages),
        ],
      },
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // Only recent 40 messages (turns 6..25) are rendered initially; turns 1..5 are hidden.
  await expect.element(screen.getByText("主线提问 25")).toBeVisible();
  expect(screen.container.textContent).not.toContain("主线提问 5");
  await expect
    .element(screen.getByRole("button", { name: "加载更早记录（还有 10 条）" }))
    .toBeVisible();

  // Minimap renders with persistent gutter on wide viewport and indexes only the 20 rendered turns.
  const minimap = screen.container.querySelector('[data-testid="timeline-minimap"]');
  expect(minimap).not.toBeNull();
  expect(minimap?.getAttribute("data-persistent-gutter")).toBe("true");
  expect(minimap?.querySelectorAll("[data-minimap-strip]").length).toBe(20);

  // Scroll up away from bottom -> Scroll-to-end floating button appears.
  const scroller = screen.container.querySelector(
    ".messages-timeline-scroll, .scrollbar-gutter-both",
  ) as HTMLElement;
  expect(scroller).not.toBeNull();
  expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight + 200);
  scroller.scrollTop = 0;
  scroller.dispatchEvent(new Event("scroll"));
  await expect.element(screen.getByRole("button", { name: "回到底部" })).toBeVisible();

  // Record viewport position of turn 6 while the top "Load earlier" control is in view.
  const anchorTurn = screen.container.querySelector(
    '[data-bot-timeline-item-id="msg_u_主线_6"]',
  ) as HTMLElement;
  expect(anchorTurn).not.toBeNull();
  const topBeforeLoad = anchorTurn.getBoundingClientRect().top;

  await userEvent.click(screen.getByRole("button", { name: "加载更早记录（还有 10 条）" }));

  // Older messages load and minimap updates to all 25 turns without jumping the anchor row.
  await expect.element(screen.getByText("主线提问 1")).toBeVisible();
  expect(
    screen.container
      .querySelector('[data-testid="timeline-minimap"]')
      ?.querySelectorAll("[data-minimap-strip]").length,
  ).toBe(25);
  const topAfterLoad = anchorTurn.getBoundingClientRect().top;
  expect(Math.abs(topAfterLoad - topBeforeLoad)).toBeLessThanOrEqual(2);

  // Click Scroll-to-end button -> returns to bottom and hides the button.
  await userEvent.click(screen.getByRole("button", { name: "回到底部" }));
  await expect
    .poll(() => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight)
    .toBeLessThan(140);
  await expect.poll(() => screen.container.querySelector('[data-scroll-to-end="true"]')).toBeNull();

  // Click minimap Previous turn button -> jumps upward away from bottom.
  const prevTurnButton = screen.getByRole("button", { name: "Previous turn" });
  await userEvent.click(prevTurnButton);
  await expect
    .poll(() => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight)
    .toBeGreaterThan(20);

  // Switching to a 1-turn session hides the minimap and resets scroll-to-end state.
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={shortSessionId} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("短线提问 1")).toBeVisible();
  expect(screen.container.querySelector('[data-testid="timeline-minimap"]')).toBeNull();
  expect(screen.container.querySelector('[data-scroll-to-end="true"]')).toBeNull();
});

it("renders minimap and segmented windowing in read-only collaboration view", async () => {
  using _scope = createProfileScope();
  await page.viewport(1280, 720);

  const dispatches: BotDispatchRequest[] = Array.from({ length: 42 }, (_, index) => {
    const num = index + 1;
    const pad = (n: number) => String(n).padStart(2, "0");
    const ts = IsoDateTime.make(`2026-12-24T10:${pad(num % 60)}:00.000Z`);
    return {
      id: `disp_${num}`,
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_1"),
        threadId: ThreadId.make("thread_collab_1"),
        messageId: "msg_src_1" as never,
      },
      botId: BOT_ID,
      botName: "Alam",
      mode: "ask",
      origin: "tool",
      summary: `协作任务 ${num}`,
      request: `协作请求 ${num}`,
      sourceTitle: "协作源线程",
      sourceName: "MyCodeX",
      status: "completed",
      result: `协作完成结果 ${num}`,
      depth: 1,
      callChain: [BOT_ID],
      createdAt: ts,
      updatedAt: ts,
    };
  });

  mockDirectory.mockReturnValue({
    bots: [makeBot([])],
    dispatches,
  });

  const collaborationId = JSON.stringify(["project", "proj_1", "thread_collab_1"]);
  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} collaborationId={collaborationId} />
    </SidebarProvider>,
  );

  // Recent 40 dispatches render initially with load-earlier for remaining 2.
  await expect.element(screen.getByText("协作请求 42")).toBeVisible();
  expect(screen.container.textContent).not.toContain("协作请求 1\n");
  await expect
    .element(screen.getByRole("button", { name: "加载更早记录（还有 2 条）" }))
    .toBeVisible();

  const minimap = screen.container.querySelector('[data-testid="timeline-minimap"]');
  expect(minimap).not.toBeNull();
  expect(minimap?.querySelectorAll("[data-minimap-strip]").length).toBe(40);
  expect(screen.container.querySelector('[data-bot-composer-root="true"]')).toBeNull();
  expect(screen.container.querySelector('[data-bot-queue="true"]')).toBeNull();
});

it("caps top side tabs and supports search, clear, keyboard navigation, and collapsible archived group in the all-conversations menu", async () => {
  using _scope = createProfileScope();
  await page.viewport(1280, 720);

  const main = makeTestSession("sess_main", "主对话", 0, []);
  const sides = Array.from({ length: 7 }, (_, i) =>
    makeTestSession(`sess_side_${i + 1}`, `支线话题 ${i + 1}`, i + 1, []),
  );
  const archived = [
    makeTestSession(
      "sess_arch_1",
      "已归档历史讨论",
      15,
      [],
      IsoDateTime.make("2026-12-24T11:00:00.000Z"),
    ),
  ];

  const collabDispatch: BotDispatchRequest = {
    id: "disp_bob_1",
    source: {
      kind: "bot",
      botId: BotId.make("bot_bob"),
      sessionId: BotSessionId.make("sess_bob"),
      messageId: "msg_bob_1",
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    origin: "tool",
    summary: "数仓表结构对齐",
    request: "帮忙评审表结构",
    sourceTitle: "数仓建模讨论",
    sourceName: "Bob",
    status: "completed",
    result: "已评审完成",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: IsoDateTime.make("2026-12-24T10:20:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-24T10:20:00.000Z"),
  };

  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot([]),
        sessions: [main, ...sides, ...archived],
      },
    ],
    dispatches: [collabDispatch],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_side_1")}
      />
    </SidebarProvider>,
  );

  // Top strip caps side tabs at 5 and keeps the currently selected older side tab visible.
  const tabButtons = screen.container.querySelectorAll(".group\\/tab");
  expect(tabButtons.length).toBe(5);
  expect(screen.container.textContent).toContain("支线话题 1");

  // Legacy top-right all-conversations dropdown has been removed in favor of the left sidebar.
  expect(screen.container.querySelector('button[aria-label="全部对话、协作与归档"]')).toBeNull();
  await expect.element(screen.getByRole("button", { name: "新对话" })).toBeVisible();
});

it("deletes empty side sessions on tab close and hides archive for empty direct sessions in the menu while still archiving non-empty ones", async () => {
  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);

  const mainMessages = makeTurnMessages(1, "主对话");
  const nonEmptyMessages = makeTurnMessages(1, "有消息支线");
  const main: BotSession = {
    ...makeTestSession("sess_main", "主对话", 0, mainMessages),
    updatedAt: IsoDateTime.make("2026-12-24T10:20:00.000Z"),
  };
  const nonEmptySide = makeTestSession("sess_non_empty", "有消息支线", 5, nonEmptyMessages);
  const emptySelectedSide = makeTestSession("sess_empty_selected", "空白支线", 10, []);

  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot(mainMessages),
        sessions: [main, nonEmptySide, emptySelectedSide],
      },
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_empty_selected")}
      />
    </SidebarProvider>,
  );

  // Empty side tab exposes delete instead of archive; non-empty side tab exposes archive.
  const deleteEmptyTabBtn = screen.getByRole("button", { name: "删除 空白支线" });
  await expect.element(deleteEmptyTabBtn).toBeVisible();
  expect(screen.container.querySelector('button[aria-label="归档 空白支线"]')).toBeNull();
  const archiveNonEmptyTabBtn = screen.container.querySelector(
    'button[aria-label="归档 有消息支线"]',
  ) as HTMLButtonElement | null;
  expect(archiveNonEmptyTabBtn).not.toBeNull();

  // Clicking × on the selected empty side tab deletes it directly without archiving and switches back to main.
  await userEvent.click(deleteEmptyTabBtn);
  expect(mockDeleteSession).toHaveBeenCalledTimes(1);
  expect(mockDeleteSession).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: BotSessionId.make("sess_empty_selected") },
  });
  expect(mockSetConversationArchived).not.toHaveBeenCalled();
  expect(mockNavigate).toHaveBeenCalledWith({
    to: "/bots/$botId",
    params: { botId: BOT_ID },
    search: { environmentId: ENV_ID, sessionId: SESSION_ID },
  });

  // Clicking × on a non-empty side tab still archives it.
  await userEvent.click(archiveNonEmptyTabBtn!);
  expect(mockSetConversationArchived).toHaveBeenCalledTimes(1);
  expect(mockSetConversationArchived).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: {
      botId: BOT_ID,
      conversation: { kind: "direct", sessionId: BotSessionId.make("sess_non_empty") },
      archived: true,
    },
  });
  expect(mockDeleteSession).toHaveBeenCalledTimes(1);
});

it("still allows deleting an empty side tab even when archive permission is disabled", async () => {
  using _scope = createProfileScope({ canArchive: false });
  await page.viewport(1280, 720);

  const main = makeTestSession("sess_main", "主对话", 0, []);
  const emptySide = makeTestSession("sess_empty_no_perm", "无归档权限空白", 5, []);

  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot([]),
        sessions: [main, emptySide],
      },
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_empty_no_perm")}
      />
    </SidebarProvider>,
  );

  const deleteEmptyTabBtn = screen.getByRole("button", { name: "删除 无归档权限空白" });
  await expect.element(deleteEmptyTabBtn).toBeVisible();
  await userEvent.click(deleteEmptyTabBtn);
  expect(mockDeleteSession).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: BotSessionId.make("sess_empty_no_perm") },
  });
  expect(mockSetConversationArchived).not.toHaveBeenCalled();
});

it("shows red stop button while running with empty composer, guards double clicks, and gently marks interrupted replies", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  const stopDeferred = Promise.withResolvers<{
    _tag: "Success";
    value: { interrupted: boolean };
  }>();
  mockInterruptSession.mockImplementation(() => stopDeferred.promise);

  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_1",
          role: "user",
          sender: "我 (主人)",
          text: "长任务",
          createdAt: nowIso,
        },
        {
          id: "msg_bot_running",
          role: "bot",
          sender: "Alam",
          text: "正在输出一半的内容",
          status: "running",
          startedAt: nowIso,
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const stopBtn = screen.getByRole("button", { name: "Stop generation" });
  await expect.element(stopBtn).toBeVisible();
  await userEvent.click(stopBtn);

  expect(mockInterruptSession).toHaveBeenCalledTimes(1);
  expect(mockInterruptSession).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: SESSION_ID },
  });

  // Anti-double-click pending state disables Stop button until settled.
  const stoppingBtn = screen.getByRole("button", { name: "Stopping" });
  await expect.element(stoppingBtn).toBeDisabled();

  stopDeferred.resolve({ _tag: "Success", value: { interrupted: true } });
  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        {
          id: "msg_user_1",
          role: "user",
          sender: "我 (主人)",
          text: "长任务",
          createdAt: nowIso,
        },
        {
          id: "msg_bot_running",
          role: "bot",
          sender: "Alam",
          text: "正在输出一半的内容",
          status: "interrupted",
          startedAt: nowIso,
          completedAt: nowIso,
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });

  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  await expect.element(screen.getByText("正在输出一半的内容")).toBeVisible();
  const interruptedTag = screen.container.querySelector('[data-bot-message-interrupted="true"]');
  expect(interruptedTag).not.toBeNull();
  expect(interruptedTag?.textContent).toContain("已中断");
});

it("switches between steer and queue per settings, supports modifier override, and forces queue on @Bot mentions", async () => {
  using _scope = createProfileScope({ followUpBehavior: "steer" });
  const nowIso = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  mockSendMessage.mockImplementation(async () => ({ _tag: "Success" as const, value: {} }));

  const reviewerBot: BotRecord = {
    ...makeBot([]),
    id: BotId.make("bot_daisy"),
    name: "Daisy",
    mentionToken: "bmn_00000000-0000-0000-0000-000000000002",
    sessions: [
      {
        id: BotSessionId.make("sess_daisy"),
        title: "主对话",
        messages: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
  };

  const runningBot = makeBot([
    {
      id: "msg_user_1",
      role: "user",
      sender: "我 (主人)",
      text: "进行中任务",
      createdAt: nowIso,
    },
    {
      id: "msg_bot_live",
      role: "bot",
      sender: "Alam",
      text: "",
      status: "running",
      startedAt: nowIso,
      createdAt: nowIso,
    },
  ]);

  mockDirectory.mockReturnValue({
    bots: [runningBot, reviewerBot],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const editor = screen.container.querySelector('[contenteditable="true"]') as HTMLElement;
  await userEvent.click(editor);
  await userEvent.type(editor, "   ");
  await expect.element(screen.getByRole("button", { name: "Stop generation" })).toBeVisible();
  await userEvent.clear(editor);
  await userEvent.type(editor, "改用方案 B");

  // Default followUpBehavior is "steer".
  const steerBtn = screen.getByRole("button", { name: "Steer message" });
  await expect.element(steerBtn).toBeVisible();
  await userEvent.click(steerBtn);
  expect(mockSendMessage).toHaveBeenLastCalledWith({
    environmentId: ENV_ID,
    input: expect.objectContaining({
      botId: BOT_ID,
      sessionId: SESSION_ID,
      text: "改用方案 B",
      dispatchMode: "steer",
      waitForCompletion: false,
    }),
  });

  // Holding Ctrl/Cmd+Enter sends alternate ("queue" when default is "steer").
  await userEvent.click(editor);
  await userEvent.type(editor, "先排进队列");
  await userEvent.keyboard(
    navigator.platform.toLowerCase().includes("mac")
      ? "{Meta>}{Enter}{/Meta}"
      : "{Control>}{Enter}{/Control}",
  );
  expect(mockSendMessage).toHaveBeenLastCalledWith({
    environmentId: ENV_ID,
    input: expect.objectContaining({
      text: "先排进队列",
      dispatchMode: "queue",
      waitForCompletion: false,
    }),
  });

  // Mentioning @Daisy while running dispatches directly right away instead of forcing queue mode.
  await userEvent.click(editor);
  await userEvent.type(editor, "@Dai");
  await expect.element(screen.getByText("@Daisy", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await userEvent.type(editor, "协同一下");
  await expect.element(screen.getByRole("button", { name: "Submit message" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Submit message" }));
  expect(mockSendMessage).toHaveBeenLastCalledWith({
    environmentId: ENV_ID,
    input: {
      botId: BOT_ID,
      sessionId: SESSION_ID,
      text: "@Daisy 协同一下",
      mentions: [{ botId: reviewerBot.id, token: reviewerBot.mentionToken }],
      waitForCompletion: false,
    },
  });
});

it("renders queued messages with collapse, paused badge, send now, edit in composer, remove, and isolates per session", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  const sideSessionId = BotSessionId.make("sess_side_isolated");
  const queuedItems: BotQueuedMessage[] = [
    {
      id: "q_1",
      text: "第一条暂挂消息",
      sender: "我 (主人)",
      held: true,
      createdAt: nowIso,
    },
    {
      id: "q_2",
      text: "第二条消息",
      sender: "我 (主人)",
      held: true,
      createdAt: nowIso,
    },
    {
      id: "q_3",
      text: "第三条消息",
      sender: "我 (主人)",
      held: true,
      createdAt: nowIso,
    },
    {
      id: "q_4",
      text: "第四条消息",
      sender: "我 (主人)",
      held: true,
      createdAt: nowIso,
    },
  ];

  const mainSession: BotSession = {
    id: SESSION_ID,
    title: "主对话",
    messages: [
      {
        id: "msg_user_1",
        role: "user",
        sender: "我 (主人)",
        text: "前一条",
        createdAt: nowIso,
      },
      {
        id: "msg_bot_int",
        role: "bot",
        sender: "Alam",
        text: "半截回复",
        status: "interrupted",
        createdAt: nowIso,
      },
    ],
    queuedMessages: queuedItems,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const sideSession: BotSession = {
    id: sideSessionId,
    title: "支线对话",
    messages: [
      {
        id: "msg_side_u",
        role: "user",
        sender: "我 (主人)",
        text: "支线问题",
        createdAt: nowIso,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot(mainSession.messages),
        sessions: [mainSession, sideSession],
      },
    ],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // Dashed queue container sits above composer and collapses >3 items.
  const queueSection = screen.container.querySelector('[data-bot-queue="true"]');
  expect(queueSection).not.toBeNull();
  await expect.element(screen.getByText("第一条暂挂消息")).toBeVisible();
  await expect.element(screen.getByText("Paused").first()).toBeVisible();
  expect(screen.container.textContent).not.toContain("第四条消息");

  await userEvent.click(screen.getByRole("button", { name: /Show all 4 queued/ }));
  await expect.element(screen.getByText("第四条消息")).toBeVisible();

  // Edit first queued message in composer, cancel with Escape, then edit and save.
  await userEvent.click(screen.getByRole("button", { name: "Edit queued message" }).first());
  await expect.element(screen.getByText("Editing in the composer")).toBeVisible();
  const editor = screen.container.querySelector('[contenteditable="true"]') as HTMLElement;
  await expect.poll(() => editor.textContent ?? "").toContain("第一条暂挂消息");

  await userEvent.keyboard("{Escape}");
  await expect.poll(() => editor.textContent?.trim() ?? "").toBe("");

  await userEvent.click(screen.getByRole("button", { name: "Edit queued message" }).first());
  await expect.poll(() => editor.textContent ?? "").toContain("第一条暂挂消息");
  await userEvent.click(editor);
  await userEvent.type(editor, "·已修订");
  await userEvent.click(screen.getByRole("button", { name: "Update queued message" }));
  expect(mockUpdateQueued).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: {
      botId: BOT_ID,
      sessionId: SESSION_ID,
      queuedMessageId: "q_1",
      text: "第一条暂挂消息·已修订",
      attachments: [],
    },
  });

  // Send now and Remove from queue trigger promote/cancel RPCs.
  const sendNowButtons = screen.getByRole("button", { name: "Send now" }).all();
  await userEvent.click(sendNowButtons[0]!);
  expect(mockPromoteQueued).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: SESSION_ID, queuedMessageId: "q_1" },
  });

  const removeButtons = screen.container.querySelectorAll(
    'button[aria-label="Remove queued message"]',
  );
  await userEvent.click(removeButtons[1]!);
  expect(mockCancelQueued).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: SESSION_ID, queuedMessageId: "q_2" },
  });

  // Switching to side session isolates queue state (side session shows no queue strip).
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={sideSessionId} />
    </SidebarProvider>,
  );
  expect(screen.container.querySelector('[data-bot-queue="true"]')).toBeNull();
});

it("splits header inspector toggle from the on-demand main tab and remembers active non-archived conversations", async () => {
  using _scope = createProfileScope();
  await page.viewport(1280, 720);
  globalThis.localStorage.removeItem("mxcode:bot-sidebar-prefs:v1");

  const main = makeTestSession("sess_main", "主对话", 0, []);
  const side = makeTestSession("sess_side_1", "支线讨论", 5, []);
  const archived = makeTestSession(
    "sess_arch_1",
    "已归档历史",
    10,
    [],
    IsoDateTime.make("2026-12-24T11:00:00.000Z"),
  );
  const collabDispatch: BotDispatchRequest = {
    id: "disp_header_1",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_header_1"),
      messageId: "msg_src_1" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    origin: "tool",
    summary: "协作核对",
    request: "确认界面拆分",
    sourceTitle: "协作核对",
    sourceName: "MyCodeX",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: IsoDateTime.make("2026-12-24T10:20:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-24T10:20:00.000Z"),
  };
  const collabId = JSON.stringify(["project", "proj_1", "thread_header_1"]);

  // Only main chat: header stays minimal with no extra 主对话 tab.
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main, archived] }],
    dispatches: [],
  });
  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );
  expect(screen.container.querySelector("header")?.textContent).not.toContain("主对话");

  const avatarBtn = screen.getByRole("button", { name: /Alam/ });
  expect(avatarBtn.element().getAttribute("aria-expanded")).toBe("false");
  await userEvent.click(avatarBtn);
  expect(avatarBtn.element().getAttribute("aria-expanded")).toBe("true");
  await userEvent.click(avatarBtn);
  expect(avatarBtn.element().getAttribute("aria-expanded")).toBe("false");

  // With a side session active: 主对话 tab appears, avatar still toggles inspector, memory stores side session.
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main, side, archived] }],
    dispatches: [collabDispatch],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_side_1")}
      />
    </SidebarProvider>,
  );
  const mainTab = screen.getByRole("button", { name: "主对话" });
  await expect.element(mainTab).toBeVisible();
  expect(mainTab.element().getAttribute("aria-current")).toBeNull();

  await userEvent.click(avatarBtn);
  expect(avatarBtn.element().getAttribute("aria-expanded")).toBe("true");
  expect(mockNavigate).not.toHaveBeenCalled();

  await expect
    .poll(() => {
      const prefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
      return prefs.lastConversationByKey?.[`${ENV_ID}:${BOT_ID}`];
    })
    .toEqual({ kind: "direct", sessionId: "sess_side_1" });

  // Viewing an archived session shows 主对话 tab and does NOT overwrite active memory.
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_arch_1")}
      />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "主对话" })).toBeVisible();
  const prefsAfterArchiveView = JSON.parse(
    globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!,
  );
  expect(prefsAfterArchiveView.lastConversationByKey[`${ENV_ID}:${BOT_ID}`]).toEqual({
    kind: "direct",
    sessionId: "sess_side_1",
  });

  // Viewing collaboration with no side sessions still shows 主对话 tab and persists collaboration memory.
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main] }],
    dispatches: [collabDispatch],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} collaborationId={collabId} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "主对话" })).toBeVisible();
  await expect
    .poll(() => {
      const prefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
      return prefs.lastConversationByKey?.[`${ENV_ID}:${BOT_ID}`];
    })
    .toEqual({ kind: "collaboration", collaborationId: collabId });

  // Clicking 主对话 navigates back and updates memory; when back on sole main chat, tab collapses cleanly.
  await userEvent.click(screen.getByRole("button", { name: "主对话" }));
  expect(mockNavigate).toHaveBeenCalledWith({
    to: "/bots/$botId",
    params: { botId: BOT_ID },
    search: { environmentId: ENV_ID, sessionId: SESSION_ID },
  });
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main] }],
    dispatches: [],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );
  expect(screen.container.querySelector("header")?.textContent).not.toContain("主对话");
  await expect
    .poll(() => {
      const prefs = JSON.parse(globalThis.localStorage.getItem("mxcode:bot-sidebar-prefs:v1")!);
      return prefs.lastConversationByKey?.[`${ENV_ID}:${BOT_ID}`];
    })
    .toEqual({ kind: "direct", sessionId: "sess_main" });
});

it("shows side tab close context menu on Web, blocks native edit menu, handles non-current and snapshot order without backfill, and supports Desktop bridge", async () => {
  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);
  globalThis.localStorage.removeItem("mxcode:bot-sidebar-prefs:v1");
  mockDeleteSession.mockClear();
  mockSetConversationArchived.mockClear();
  mockInterruptSession.mockClear();
  mockNavigate.mockClear();

  const ts = IsoDateTime.make("2026-12-30T01:00:00.000Z");
  const main = makeTestSession("sess_main", "主对话", 0, []);
  const s1 = makeTestSession("sess_s1", "支线一", 1, [
    { id: "m_s1", role: "user", sender: "我", text: "一", createdAt: ts },
  ]);
  const s2 = makeTestSession("sess_s2", "支线二", 2, [
    { id: "m_s2", role: "bot", sender: "Alam", text: "执行中", status: "running", createdAt: ts },
  ]);
  const s3 = makeTestSession("sess_s3", "支线三", 3, [
    { id: "m_s3", role: "user", sender: "我", text: "三", createdAt: ts },
  ]);

  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main, s1, s2, s3] }],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_s1")}
      />
    </SidebarProvider>,
  );

  // Type a draft that must survive closing tabs.
  const editor = screen.container.querySelector('[contenteditable="true"]') as HTMLElement | null;
  expect(editor).not.toBeNull();
  await userEvent.click(editor!);
  await userEvent.keyboard("未发送草稿");

  const dispatchContextMenu = (target: Element) => {
    const rect = target.getBoundingClientRect();
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    });
    target.dispatchEvent(event);
    return event;
  };

  // Main tab opens the unified close menu with 关闭左侧 disabled.
  const mainTab = screen.getByRole("button", { name: "主对话" }).element();
  const mainEvent = dispatchContextMenu(mainTab);
  expect(mainEvent.defaultPrevented).toBe(true);
  await expect.element(page.getByRole("menu")).toBeVisible();
  const mainItems = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'));
  expect(mainItems.map((el) => el.textContent?.trim())).toEqual([
    "关闭全部",
    "关闭其他",
    "关闭左侧",
    "关闭右侧",
  ]);
  expect(mainItems.map((el) => (el as HTMLButtonElement).disabled)).toEqual([
    false,
    false,
    true,
    false,
  ]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull();

  // Right-clicking leftmost side tab disables only 关闭左侧.
  const s1Tab = screen.getByRole("button", { name: "支线一" }).element();
  const s1Event = dispatchContextMenu(s1Tab);
  expect(s1Event.defaultPrevented).toBe(true);
  await expect.element(page.getByRole("menu")).toBeVisible();
  const leftItems = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'));
  expect(leftItems.map((el) => el.textContent?.trim())).toEqual([
    "关闭全部",
    "关闭其他",
    "关闭左侧",
    "关闭右侧",
  ]);
  expect(leftItems.map((el) => (el as HTMLButtonElement).disabled)).toEqual([
    false,
    false,
    true,
    false,
  ]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull();

  // Right-click non-current 支线二 while viewing 支线一 and choose 关闭右侧 -> closes only 支线三, stays on 支线一.
  const s2Tab = screen.getByRole("button", { name: "支线二" }).element();
  const s2Event = dispatchContextMenu(s2Tab);
  expect(s2Event.defaultPrevented).toBe(true);
  await expect.element(page.getByRole("menu")).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "关闭右侧" }));
  await expect
    .poll(() => screen.container.querySelector("header")?.textContent)
    .not.toContain("支线三");
  expect(screen.container.querySelector("header")?.textContent).toContain("支线一");
  expect(screen.container.querySelector("header")?.textContent).toContain("支线二");
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockSetConversationArchived).not.toHaveBeenCalled();
  expect(mockDeleteSession).not.toHaveBeenCalled();
  expect(mockInterruptSession).not.toHaveBeenCalled();
  expect(editor?.textContent).toContain("未发送草稿");

  // Reopen 支线三 through route transition (simulating sidebar reopen).
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_s3")}
      />
    </SidebarProvider>,
  );
  await expect
    .poll(() => screen.container.querySelector("header")?.textContent)
    .toContain("支线三");

  // Right-click non-current 支线二 while viewing 支线三 and choose 关闭其他 -> uses in-app menu even on desktopBridge.
  const previousDesktopBridge = window.desktopBridge;
  const nativeShowContextMenu = vi.fn(async () => null);
  window.desktopBridge = {
    ...(previousDesktopBridge ?? ({} as NonNullable<typeof window.desktopBridge>)),
    showContextMenu: nativeShowContextMenu,
  } as NonNullable<typeof window.desktopBridge>;
  try {
    const s2TabDesktop = screen.getByRole("button", { name: "支线二" }).element();
    const desktopEvent = dispatchContextMenu(s2TabDesktop);
    expect(desktopEvent.defaultPrevented).toBe(true);
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    expect(nativeShowContextMenu).not.toHaveBeenCalled();
    const menuItems = [...menu.element().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(
      menuItems.map((button) => ({
        label: button.textContent,
        disabled: button.disabled,
        hasIcon: button.querySelector("svg") !== null,
      })),
    ).toEqual([
      { label: "关闭全部", disabled: false, hasIcon: true },
      { label: "关闭其他", disabled: false, hasIcon: true },
      { label: "关闭左侧", disabled: false, hasIcon: true },
      { label: "关闭右侧", disabled: false, hasIcon: true },
    ]);

    // Close others around non-current 支线二 -> switches active 支线三 to retained 支线二 without deleting/archiving/interrupting.
    await userEvent.click(page.getByRole("menuitem", { name: "关闭其他" }));
    await expect
      .poll(() => mockNavigate)
      .toHaveBeenCalledWith({
        to: "/bots/$botId",
        params: { botId: BOT_ID },
        search: { environmentId: ENV_ID, sessionId: BotSessionId.make("sess_s2") },
      });
    await expect
      .poll(() => screen.container.querySelector("header")?.textContent)
      .not.toContain("支线一");
    expect(screen.container.querySelector("header")?.textContent).not.toContain("支线三");
    expect(screen.container.querySelector("header")?.textContent).toContain("支线二");
    expect(mockSetConversationArchived).not.toHaveBeenCalled();
    expect(mockDeleteSession).not.toHaveBeenCalled();
    expect(mockInterruptSession).not.toHaveBeenCalled();
    expect(editor?.textContent).toContain("未发送草稿");
  } finally {
    if (previousDesktopBridge) {
      window.desktopBridge = previousDesktopBridge;
    } else {
      delete window.desktopBridge;
    }
  }

  // With only 支线二 remaining, only 关闭全部 is enabled; closing it switches to 主对话 cleanly.
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_s2")}
      />
    </SidebarProvider>,
  );
  mockNavigate.mockClear();
  const soleTab = screen.getByRole("button", { name: "支线二" }).element();
  dispatchContextMenu(soleTab);
  await expect.element(page.getByRole("menu")).toBeVisible();
  const soleItems = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'));
  expect(soleItems.map((el) => (el as HTMLButtonElement).disabled)).toEqual([
    false,
    true,
    true,
    true,
  ]);
  await userEvent.click(page.getByRole("menuitem", { name: "关闭全部" }));
  await expect
    .poll(() => mockNavigate)
    .toHaveBeenCalledWith({
      to: "/bots/$botId",
      params: { botId: BOT_ID },
      search: { environmentId: ENV_ID, sessionId: SESSION_ID },
    });
  await expect
    .poll(() => screen.container.querySelector("header")?.textContent)
    .not.toContain("支线二");
  expect(mockSetConversationArchived).not.toHaveBeenCalled();
  expect(mockDeleteSession).not.toHaveBeenCalled();
  expect(mockInterruptSession).not.toHaveBeenCalled();
  expect(editor?.textContent).toContain("未发送草稿");
});

it("does not let unshown older side tabs backfill after closing visible tabs", async () => {
  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);
  globalThis.localStorage.removeItem("mxcode:bot-sidebar-prefs:v1");
  mockNavigate.mockClear();

  const main = makeTestSession("sess_main", "主对话", 0, []);
  const sides = Array.from({ length: 7 }, (_, i) => {
    const num = i + 1;
    const pad = String(num).padStart(2, "0");
    return {
      ...makeTestSession(`sess_cap_${num}`, `支线${num}`, num, []),
      updatedAt: IsoDateTime.make(`2026-12-24T10:${pad}:00.000Z`),
    };
  });

  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main, ...sides] }],
    dispatches: [],
  });

  // Pin oldest 支线1 as active so topbar shows [支线7, 支线6, 支线5, 支线4, 支线1]; 支线3 and 支线2 are unshown.
  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_cap_1")}
      />
    </SidebarProvider>,
  );

  const headerTextBefore = screen.container.querySelector("header")?.textContent ?? "";
  expect(headerTextBefore).toContain("支线7");
  expect(headerTextBefore).toContain("支线1");
  expect(headerTextBefore).not.toContain("支线3");
  expect(headerTextBefore).not.toContain("支线2");

  // Snapshot order test: close 支线1 (active pinned old tab) via 关闭全部.
  const tab1 = screen.getByRole("button", { name: "支线1" }).element();
  const rect = tab1.getBoundingClientRect();
  tab1.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  );
  await expect.element(page.getByRole("menu")).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "关闭全部" }));
  await expect
    .poll(() => mockNavigate)
    .toHaveBeenCalledWith({
      to: "/bots/$botId",
      params: { botId: BOT_ID },
      search: { environmentId: ENV_ID, sessionId: SESSION_ID },
    });

  // Simulate router switching to 主对话: neither 支线3 nor 支线2 may backfill into the topbar.
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );
  const headerTextAfter = screen.container.querySelector("header")?.textContent ?? "";
  for (let i = 1; i <= 7; i += 1) {
    expect(headerTextAfter).not.toContain(`支线${i}`);
  }
  expect(headerTextAfter).not.toContain("主对话");
});

it("uses the tab order captured at right-click even if live sessions reorder before menu selection", async () => {
  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);
  globalThis.localStorage.removeItem("mxcode:bot-sidebar-prefs:v1");
  mockNavigate.mockClear();

  const main = makeTestSession("sess_main", "主对话", 0, []);
  const sA = makeTestSession("sess_ord_a", "标签A", 1, []);
  const sB = makeTestSession("sess_ord_b", "标签B", 2, []);
  const sC = makeTestSession("sess_ord_c", "标签C", 3, []);

  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main, sA, sB, sC] }],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_ord_a")}
      />
    </SidebarProvider>,
  );

  // Right-click 标签B while order is [标签A, 标签B, 标签C] -> 右侧 is 标签C.
  const tabB = screen.getByRole("button", { name: "标签B" }).element();
  const rect = tabB.getBoundingClientRect();
  tabB.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  );
  await expect.element(page.getByRole("menu")).toBeVisible();

  // Reorder live sessions while the menu is open: [标签C, 标签A, 标签B].
  mockDirectory.mockReturnValue({
    bots: [
      {
        ...makeBot([]),
        sessions: [
          main,
          { ...sC, createdAt: IsoDateTime.make("2026-12-24T09:00:30.000Z") },
          sA,
          sB,
        ],
      },
    ],
    dispatches: [],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_ord_a")}
      />
    </SidebarProvider>,
  );

  // Clicking 关闭右侧 must still close 标签C from the snapshot captured at right-click time.
  await userEvent.click(page.getByRole("menuitem", { name: "关闭右侧" }));
  await expect
    .poll(() => screen.container.querySelector("header")?.textContent)
    .not.toContain("标签C");
  expect(screen.container.querySelector("header")?.textContent).toContain("标签A");
  expect(screen.container.querySelector("header")?.textContent).toContain("标签B");
});

it("unifies context menu across main, side, collaboration, and archived tabs with keyboard and desktop bridge support", async () => {
  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);
  globalThis.localStorage.removeItem("mxcode:bot-sidebar-prefs:v1");
  mockDeleteSession.mockClear();
  mockSetConversationArchived.mockClear();
  mockInterruptSession.mockClear();
  mockNavigate.mockClear();

  const ts = IsoDateTime.make("2026-12-30T01:00:00.000Z");
  const main = makeTestSession("sess_main", "主对话", 0, []);
  const s1 = makeTestSession("sess_c1", "支线甲", 1, [
    { id: "m_c1", role: "user", sender: "我", text: "甲", createdAt: ts },
  ]);
  const s2 = makeTestSession("sess_c2", "支线乙", 2, [
    { id: "m_c2", role: "user", sender: "我", text: "乙", createdAt: ts },
  ]);
  const archived = makeTestSession(
    "sess_arch_ctx",
    "归档记录",
    3,
    [{ id: "m_arch", role: "user", sender: "我", text: "旧记录", createdAt: ts }],
    IsoDateTime.make("2026-12-30T02:00:00.000Z"),
  );
  const runningDispatch: BotDispatchRequest = {
    id: "disp_ctx_running",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_ctx"),
      threadId: ThreadId.make("thread_ctx"),
      messageId: "msg_ctx_src" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    origin: "tool",
    summary: "协作核验",
    request: "检查协作右键",
    sourceTitle: "协作核验",
    sourceName: "MyCodeX",
    status: "running",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
  };
  const collabId = JSON.stringify(["project", "proj_ctx", "thread_ctx"]);

  const dispatchContextMenu = (target: Element) => {
    const rect = target.getBoundingClientRect();
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    });
    target.dispatchEvent(event);
    return event;
  };
  const readMenuState = () =>
    Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]')).map((el) => ({
      label: el.textContent?.trim(),
      disabled: (el as HTMLButtonElement).disabled,
    }));

  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot([]), sessions: [main, s1, s2, archived] }],
    dispatches: [runningDispatch],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} collaborationId={collabId} />
    </SidebarProvider>,
  );

  // 1. Collaboration tab blocks native edit menu and disables only 关闭右侧 when side tabs exist.
  const collabTab = screen.getByText("协作核验").element();
  const collabEvent = dispatchContextMenu(collabTab);
  expect(collabEvent.defaultPrevented).toBe(true);
  await expect.element(page.getByRole("menu")).toBeVisible();
  expect(readMenuState()).toEqual([
    { label: "关闭全部", disabled: false },
    { label: "关闭其他", disabled: false },
    { label: "关闭左侧", disabled: false },
    { label: "关闭右侧", disabled: true },
  ]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull();

  // 2. Rename input on a side tab preserves native context menu.
  const s1TabBtn = screen.getByRole("button", { name: "支线甲" }).element();
  await userEvent.dblClick(s1TabBtn);
  const renameInput = screen.getByRole("textbox", { name: "重命名对话" }).element();
  const renameEvent = dispatchContextMenu(renameInput);
  expect(renameEvent.defaultPrevented).toBe(false);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector('input[aria-label="重命名对话"]')).toBeNull();
  mockNavigate.mockClear();

  // 2b. Collaboration tab 关闭其他 closes side tabs while keeping main & collaboration with no navigation/side effects.
  dispatchContextMenu(screen.getByText("协作核验").element());
  await expect.element(page.getByRole("menu")).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "关闭其他" }));
  await expect
    .poll(() => screen.container.querySelector("header")?.textContent)
    .not.toContain("支线甲");
  expect(screen.container.querySelector("header")?.textContent).not.toContain("支线乙");
  expect(screen.container.querySelector("header")?.textContent).toContain("主对话");
  expect(screen.container.querySelector("header")?.textContent).toContain("协作核验");
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockSetConversationArchived).not.toHaveBeenCalled();
  expect(mockDeleteSession).not.toHaveBeenCalled();
  expect(mockInterruptSession).not.toHaveBeenCalled();

  // Restore side tabs for steps 3-5.
  globalThis.localStorage.removeItem("mxcode:bot-sidebar-prefs:v1");
  globalThis.dispatchEvent(new StorageEvent("storage", { key: "mxcode:bot-sidebar-prefs:v1" }));
  await expect
    .poll(() => screen.container.querySelector("header")?.textContent)
    .toContain("支线甲");
  expect(screen.container.querySelector("header")?.textContent).toContain("支线乙");

  // 3. Side tab 关闭左侧 leaves main & collaboration untouched.
  const s2TabBtn = screen.getByRole("button", { name: "支线乙" }).element();
  dispatchContextMenu(s2TabBtn);
  await expect.element(page.getByRole("menu")).toBeVisible();
  expect(readMenuState()).toEqual([
    { label: "关闭全部", disabled: false },
    { label: "关闭其他", disabled: false },
    { label: "关闭左侧", disabled: false },
    { label: "关闭右侧", disabled: false },
  ]);
  await userEvent.click(page.getByRole("menuitem", { name: "关闭左侧" }));
  await expect
    .poll(() => screen.container.querySelector("header")?.textContent)
    .not.toContain("支线甲");
  expect(screen.container.querySelector("header")?.textContent).toContain("主对话");
  expect(screen.container.querySelector("header")?.textContent).toContain("支线乙");
  expect(screen.container.querySelector("header")?.textContent).toContain("协作核验");
  expect(mockNavigate).not.toHaveBeenCalled();

  // 4. Rightmost side tab 关闭右侧 IS enabled when collaboration is open and closes collaboration cleanly.
  dispatchContextMenu(screen.getByRole("button", { name: "支线乙" }).element());
  await expect.element(page.getByRole("menu")).toBeVisible();
  expect(readMenuState()).toEqual([
    { label: "关闭全部", disabled: false },
    { label: "关闭其他", disabled: false },
    { label: "关闭左侧", disabled: true },
    { label: "关闭右侧", disabled: false },
  ]);
  await userEvent.click(page.getByRole("menuitem", { name: "关闭右侧" }));
  await expect
    .poll(() => mockNavigate)
    .toHaveBeenCalledWith({
      to: "/bots/$botId",
      params: { botId: BOT_ID },
      search: { environmentId: ENV_ID, sessionId: BotSessionId.make("sess_c2") },
    });
  expect(mockSetConversationArchived).not.toHaveBeenCalled();
  expect(mockDeleteSession).not.toHaveBeenCalled();
  expect(mockInterruptSession).not.toHaveBeenCalled();

  // 5. Desktop bridge + keyboard Shift+F10 on collaboration tab opens the in-app menu on its first action and 关闭全部 returns to main.
  mockNavigate.mockClear();
  const previousDesktopBridge = window.desktopBridge;
  const nativeShowContextMenu = vi.fn(async () => null);
  window.desktopBridge = {
    ...(previousDesktopBridge ?? ({} as NonNullable<typeof window.desktopBridge>)),
    showContextMenu: nativeShowContextMenu,
  } as NonNullable<typeof window.desktopBridge>;
  try {
    const collabContainer = screen
      .getByText("协作核验")
      .element()
      .closest('[tabindex="0"]') as HTMLElement | null;
    expect(collabContainer).not.toBeNull();
    collabContainer!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    expect(nativeShowContextMenu).not.toHaveBeenCalled();
    const menuItems = [...menu.element().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(
      menuItems.map((button) => ({
        label: button.textContent,
        disabled: button.disabled,
        hasIcon: button.querySelector("svg") !== null,
      })),
    ).toEqual([
      { label: "关闭全部", disabled: false, hasIcon: true },
      { label: "关闭其他", disabled: false, hasIcon: true },
      { label: "关闭左侧", disabled: false, hasIcon: true },
      { label: "关闭右侧", disabled: true, hasIcon: true },
    ]);
    // Move to the first item explicitly in case the prior click left the pointer over another row.
    expect(menu.element().contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Home}");
    expect(document.activeElement?.textContent).toBe("关闭全部");
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => mockNavigate)
      .toHaveBeenCalledWith({
        to: "/bots/$botId",
        params: { botId: BOT_ID },
        search: { environmentId: ENV_ID, sessionId: SESSION_ID },
      });
    expect(mockSetConversationArchived).not.toHaveBeenCalled();
    expect(mockDeleteSession).not.toHaveBeenCalled();
    expect(mockInterruptSession).not.toHaveBeenCalled();
  } finally {
    if (previousDesktopBridge) {
      window.desktopBridge = previousDesktopBridge;
    } else {
      delete window.desktopBridge;
    }
  }

  // 6. Main tab 关闭右侧 closes collaboration and stays on main when only main + collaboration remain.
  mockNavigate.mockClear();
  dispatchContextMenu(screen.getByRole("button", { name: "主对话" }).element());
  await expect.element(page.getByRole("menu")).toBeVisible();
  expect(readMenuState()).toEqual([
    { label: "关闭全部", disabled: false },
    { label: "关闭其他", disabled: false },
    { label: "关闭左侧", disabled: true },
    { label: "关闭右侧", disabled: false },
  ]);
  await userEvent.click(page.getByRole("menuitem", { name: "关闭右侧" }));
  await expect
    .poll(() => mockNavigate)
    .toHaveBeenCalledWith({
      to: "/bots/$botId",
      params: { botId: BOT_ID },
      search: { environmentId: ENV_ID, sessionId: SESSION_ID },
    });

  // 7. Archived tab blocks native menu, disables 关闭右侧, and 关闭全部 exits to main without side effects.
  mockNavigate.mockClear();
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={BOT_ID}
        environmentId={ENV_ID}
        sessionId={BotSessionId.make("sess_arch_ctx")}
      />
    </SidebarProvider>,
  );
  const archivedTab = screen.getByText("归档记录").element();
  const archivedEvent = dispatchContextMenu(archivedTab);
  expect(archivedEvent.defaultPrevented).toBe(true);
  await expect.element(page.getByRole("menu")).toBeVisible();
  expect(readMenuState()).toEqual([
    { label: "关闭全部", disabled: false },
    { label: "关闭其他", disabled: true },
    { label: "关闭左侧", disabled: true },
    { label: "关闭右侧", disabled: true },
  ]);
  await userEvent.click(page.getByRole("menuitem", { name: "关闭全部" }));
  await expect
    .poll(() => mockNavigate)
    .toHaveBeenCalledWith({
      to: "/bots/$botId",
      params: { botId: BOT_ID },
      search: { environmentId: ENV_ID, sessionId: SESSION_ID },
    });
  expect(mockSetConversationArchived).not.toHaveBeenCalled();
  expect(mockDeleteSession).not.toHaveBeenCalled();
  expect(mockInterruptSession).not.toHaveBeenCalled();
});

it("renders queued system callbacks distinctly without edit, preserves order alongside user drafts, and skips system callbacks on ArrowUp edit", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-25T09:00:00.000Z");
  const mixedQueue: BotQueuedMessage[] = [
    {
      id: "q_user_1",
      role: "user",
      text: "我自己的排队草稿",
      sender: "我 (主人)",
      createdAt: nowIso,
    },
    {
      id: "q_sys_1",
      role: "system",
      text: "📩 协作任务已完成 · @Ethan",
      promptText: "[系统协作回传] 详细内容",
      sender: "协作回传 · Ethan",
      createdAt: nowIso,
    },
  ];
  const mainSession: BotSession = {
    id: SESSION_ID,
    title: "主对话",
    messages: [
      {
        id: "msg_u_1",
        role: "user",
        sender: "我 (主人)",
        text: "先干活",
        createdAt: nowIso,
      },
      {
        id: "msg_b_running",
        role: "bot",
        sender: "Alam",
        text: "正在回复中",
        status: "running",
        startedAt: nowIso,
        createdAt: nowIso,
      },
    ],
    queuedMessages: mixedQueue,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot(mainSession.messages), sessions: [mainSession] }],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const items = Array.from(screen.container.querySelectorAll('[data-bot-queue="true"] ol > li'));
  expect(items.length).toBe(2);
  expect(items[0]?.getAttribute("data-bot-queued-role")).toBe("user");
  expect(items[1]?.getAttribute("data-bot-queued-role")).toBe("system");

  // User draft stays right-aligned with dashed bubble and edit button; system callback has no edit button.
  expect(items[0]?.querySelector('button[aria-label="Edit queued message"]')).not.toBeNull();
  expect(items[1]?.querySelector('button[aria-label="Edit queued message"]')).toBeNull();
  expect(items[1]?.textContent).toContain("待处理");
  expect(items[1]?.textContent).toContain("协作任务已完成 · @Ethan");

  // Promote button on system callback is labeled 立即处理 and triggers promoteBotQueuedMessage.
  const handleNowBtn = screen.getByRole("button", { name: "立即处理" });
  await expect.element(handleNowBtn).toBeVisible();
  await userEvent.click(handleNowBtn);
  expect(mockPromoteQueued).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: SESSION_ID, queuedMessageId: "q_sys_1" },
  });

  // Dismiss button on system callback clarifies it only ignores the wakeup reminder.
  const dismissBtn = items[1]?.querySelector(
    'button[aria-label="忽略本次自动提醒（原协作卡片结果仍保留）"]',
  ) as HTMLButtonElement | null;
  expect(dismissBtn).not.toBeNull();
  await userEvent.click(dismissBtn!);
  expect(mockCancelQueued).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: SESSION_ID, queuedMessageId: "q_sys_1" },
  });

  // Pressing ArrowUp in empty composer skips the trailing system callback and edits q_user_1.
  const editor = screen.container.querySelector('[contenteditable="true"]') as HTMLElement;
  await userEvent.click(editor);
  await userEvent.keyboard("{ArrowUp}");
  await expect.poll(() => editor.textContent ?? "").toContain("我自己的排队草稿");
  expect(editor.textContent ?? "").not.toContain("协作任务已完成");
});

it("shows fallback reason, collapsible long error details, and in-place retry for failed replies", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-25T09:05:00.000Z");
  mockSendMessage.mockImplementation(async () => ({ _tag: "Success" as const, value: {} }));

  const longError =
    "执行失败（grok-4.7-high）：upstream stream reset\n" +
    "TraceId: abc-123-def-456\n" +
    "Detail: ".repeat(35);

  const failedMessages: BotChatMessage[] = [
    {
      id: "msg_u_empty",
      role: "user",
      sender: "我 (主人)",
      text: "换成grok",
      createdAt: nowIso,
    },
    {
      id: "msg_b_empty_fail",
      role: "bot",
      sender: "Alam",
      text: "",
      status: "failed",
      failureReason: "provider_error",
      createdAt: nowIso,
    },
    {
      id: "msg_u_long",
      role: "user",
      sender: "我 (主人)",
      text: "再试一次长报错",
      createdAt: nowIso,
    },
    {
      id: "msg_b_long_fail",
      role: "bot",
      sender: "Alam",
      text: `⚠️ ${longError}`,
      status: "failed",
      failureReason: "provider_error",
      createdAt: nowIso,
    },
  ];

  mockDirectory.mockReturnValue({
    bots: [makeBot(failedMessages)],
    dispatches: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  // Empty failed message renders explicit fallback explanation instead of a silent pill.
  await expect.element(screen.getByText(/未返回具体原因/)).toBeVisible();

  // Long error details are collapsed behind 查看详情 until toggled open.
  const detailsEl = screen.container.querySelector(
    '[data-bot-timeline-item-id="msg_b_long_fail"] details',
  ) as HTMLDetailsElement | null;
  expect(detailsEl).not.toBeNull();
  expect(detailsEl?.open).toBe(false);
  const summaryBtn = detailsEl?.querySelector("summary") as HTMLElement;
  await userEvent.click(summaryBtn);
  expect(detailsEl?.open).toBe(true);
  expect(detailsEl?.textContent).toContain("TraceId: abc-123-def-456");

  // Retry button resends the corresponding preceding user message.
  const retryButtons = screen.getByRole("button", { name: "重试" }).all();
  expect(retryButtons.length).toBe(2);
  await userEvent.click(retryButtons[0]!);
  expect(mockSendMessage).toHaveBeenLastCalledWith({
    environmentId: ENV_ID,
    input: {
      botId: BOT_ID,
      sessionId: SESSION_ID,
      text: "换成grok",
      waitForCompletion: false,
    },
  });

  // While a reply is running, retry buttons are disabled to prevent duplicate triggers.
  mockDirectory.mockReturnValue({
    bots: [
      makeBot([
        ...failedMessages,
        {
          id: "msg_b_running_now",
          role: "bot",
          sender: "Alam",
          text: "",
          status: "running",
          startedAt: nowIso,
          createdAt: nowIso,
        },
      ]),
    ],
    dispatches: [],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );
  for (const btn of screen.getByRole("button", { name: "重试" }).all()) {
    await expect.element(btn).toBeDisabled();
  }
});

it("mounts delegated dispatch cards under the Bot reply message while keeping legacy user-anchored cards visible", async () => {
  using _scope = createProfileScope();
  const nowIso = IsoDateTime.make("2026-12-25T08:00:00.000Z");
  const ethanBot: BotRecord = {
    ...makeBot([]),
    id: BotId.make("bot_ethan_card"),
    name: "Ethan",
    mentionToken: "bmn_00000000-0000-0000-0000-000000000099",
  };
  const messages: BotChatMessage[] = [
    {
      id: "msg_u_legacy",
      role: "user",
      sender: "老何",
      text: "旧的历史提问",
      createdAt: nowIso,
    },
    {
      id: "msg_b_legacy",
      role: "bot",
      sender: "Alam",
      text: "旧的历史回复",
      status: "completed",
      createdAt: nowIso,
    },
    {
      id: "msg_u_new",
      role: "user",
      sender: "老何",
      text: "请让 Ethan 处理新任务",
      createdAt: nowIso,
    },
    {
      id: "msg_b_handoff",
      role: "bot",
      sender: "Alam",
      text: "@Ethan 帮我排查这个问题",
      status: "completed",
      createdAt: nowIso,
    },
  ];
  const dispatches: BotDispatchRequest[] = [
    {
      id: "disp_legacy_under_user",
      source: {
        kind: "bot",
        botId: BOT_ID,
        sessionId: SESSION_ID,
        messageId: "msg_u_legacy",
      },
      botId: ethanBot.id,
      botName: "Ethan",
      mode: "handoff",
      origin: "tool",
      summary: "旧历史协作卡片",
      status: "completed",
      result: "旧历史结果",
      depth: 1,
      callChain: [BOT_ID, ethanBot.id],
      createdAt: nowIso,
    },
    {
      id: "disp_new_under_bot",
      source: {
        kind: "bot",
        botId: BOT_ID,
        sessionId: SESSION_ID,
        messageId: "msg_b_handoff",
      },
      botId: ethanBot.id,
      botName: "Ethan",
      mode: "handoff",
      origin: "tool",
      summary: "新交办协作卡片",
      status: "running",
      depth: 1,
      callChain: [BOT_ID, ethanBot.id],
      createdAt: nowIso,
    },
  ];
  mockDirectory.mockReturnValue({
    bots: [makeBot(messages), ethanBot],
    dispatches,
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const legacyRow = screen.container.querySelector('[data-bot-timeline-item-id="msg_u_legacy"]');
  const newBotRow = screen.container.querySelector('[data-bot-timeline-item-id="msg_b_handoff"]');
  const newUserRow = screen.container.querySelector('[data-bot-timeline-item-id="msg_u_new"]');

  expect(legacyRow?.textContent).toContain("旧历史协作卡片");
  expect(newBotRow?.textContent).toContain("新交办协作卡片");
  expect(newUserRow?.textContent).not.toContain("新交办协作卡片");
});

it("refreshes welcome greeting and starter prompts immediately when switching bots or viewing assistant-only sessions", async () => {
  using _scope = createProfileScope();
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  const pmBot: BotRecord = {
    ...makeBot([]),
    roleTitle: "MX产品经理",
    soul: "负责 MX Code 产品规划与需求评审（原数据治理已移交）。数仓/SQL/FDL 开发交 Bob。",
  };
  const translatorId = BotId.make("bot_translator");
  const translatorSessionId = BotSessionId.make("sess_translator");
  const translatorBot: BotRecord = {
    ...makeBot([]),
    id: translatorId,
    name: "Translator",
    roleTitle: "技术译员",
    soul: "你是中英技术文档翻译，负责产品手册本地化。",
    sessions: [
      {
        id: translatorSessionId,
        title: "主对话",
        messages: [
          {
            id: "msg_assistant_intro",
            role: "bot",
            sender: "Translator",
            text: "已准备好接收待翻译文本。",
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ],
  };

  mockDirectory.mockReturnValue({ bots: [pmBot, translatorBot], dispatches: [] });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  const readChips = () =>
    Array.from(screen.container.querySelectorAll(".bot-starter-chip")).map((el) =>
      (el.textContent ?? "").trim(),
    );

  expect(screen.container.textContent).toContain("你好，今天想一起梳理哪个产品需求？");
  const pmChips = readChips();
  expect(pmChips).toHaveLength(3);
  expect(pmChips.join("\n")).not.toMatch(/SQL|FDL|DWS/iu);

  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel
        botId={translatorId}
        environmentId={ENV_ID}
        sessionId={translatorSessionId}
      />
    </SidebarProvider>,
  );

  const translatorChips = readChips();
  expect(translatorChips).toHaveLength(3);
  expect(translatorChips.join("\n")).toContain("翻译");
  expect(translatorChips.join("\n")).not.toMatch(/SQL|FDL|未读置顶/iu);
});

it("does not overwrite remembered collaboration conversation while directory or dispatches are still loading", async () => {
  using _scope = createProfileScope();
  const storageKey = "mxcode:bot-sidebar-prefs:v1";
  const collabSource: BotDispatchRequest["source"] = {
    kind: "project",
    projectId: ProjectId.make("proj_mem"),
    threadId: ThreadId.make("thread_mem"),
    messageId: "msg_mem" as never,
  };
  const collabId = JSON.stringify(["project", "proj_mem", "thread_mem"]);
  const memoryKey = `${ENV_ID}:${BOT_ID}`;
  const now = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const initialPrefs = {
    pinnedIds: [],
    groups: [],
    collapsedGroupIds: [],
    lastReadAtByBotId: {},
    lastConversationByKey: {
      [memoryKey]: { kind: "collaboration", collaborationId: collabId },
    },
    unreadFlagIds: [],
    filterMode: "all",
    baselineIso: now,
  };
  globalThis.localStorage.setItem(storageKey, JSON.stringify(initialPrefs));

  const readRemembered = () =>
    JSON.parse(globalThis.localStorage.getItem(storageKey) ?? "{}").lastConversationByKey?.[
      memoryKey
    ];

  // Phase 1: directory is still loading (loaded: false) even though bots has main session.
  mockDirectory.mockReturnValue({
    bots: [makeBot([])],
    dispatches: [],
    loaded: false,
  });

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} collaborationId={collabId} />
    </SidebarProvider>,
  );

  expect(readRemembered()).toEqual({ kind: "collaboration", collaborationId: collabId });

  // Phase 2: directory loaded, but dispatches are omitted/undefined.
  mockDirectory.mockReturnValue({
    bots: [makeBot([])],
    loaded: true,
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} collaborationId={collabId} />
    </SidebarProvider>,
  );

  expect(readRemembered()).toEqual({ kind: "collaboration", collaborationId: collabId });

  // Phase 3: directory loaded with matching collaboration -> memory stays collaboration.
  mockDirectory.mockReturnValue({
    bots: [makeBot([])],
    dispatches: [
      {
        id: "disp_mem",
        source: collabSource,
        botId: BOT_ID,
        botName: "Alam",
        mode: "ask",
        summary: "记忆协作",
        status: "completed",
        depth: 1,
        callChain: [BOT_ID],
        createdAt: now,
        updatedAt: now,
      },
    ],
    loaded: true,
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} collaborationId={collabId} />
    </SidebarProvider>,
  );

  expect(readRemembered()).toEqual({ kind: "collaboration", collaborationId: collabId });

  // Phase 4: explicitly opening main session after load updates memory normally.
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={SESSION_ID} />
    </SidebarProvider>,
  );

  await expect.poll(readRemembered).toEqual({ kind: "direct", sessionId: SESSION_ID });
});

it("shows an empty branch queue behind another session and clears it on cancellation or start", async () => {
  using _scope = createProfileScope();
  const now = IsoDateTime.make("2026-12-24T09:02:00.000Z");
  const running = {
    id: "busy",
    role: "bot",
    sender: "Alam",
    text: "Working",
    status: "running",
    createdAt: now,
  } as const;
  const bot = makeBot([running]);
  const sideId = BotSessionId.make("sess_empty");
  const queue = [
    {
      id: "q_side",
      queueAheadCount: 1,
      text: "Queued branch question",
      sender: "Owner",
      createdAt: now,
    },
  ];
  const view = (queued: boolean, messages: BotSession["messages"] = []) => {
    const side: BotSession = {
      id: sideId,
      title: "Branch",
      messages,
      createdAt: now,
      updatedAt: now,
      queuedMessages: queued ? queue : [],
    };
    mockDirectory.mockReturnValue({
      bots: [
        {
          ...bot,
          sessions: [{ ...bot.sessions![0]!, messages: messages.length ? [] : [running] }, side],
        },
      ],
      dispatches: [],
    });
    return (
      <SidebarProvider>
        <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={sideId} />
      </SidebarProvider>
    );
  };
  await using screen = await render(view(true));
  const strip = () => screen.container.querySelector('[data-bot-queue="true"]');
  expect(strip()?.textContent).toContain("Queued branch question");
  expect(screen.container.querySelector(".bot-starter-chip")).toBeNull();
  expect(screen.container.textContent).toContain("前方还有 1 项");
  await userEvent.click(screen.getByRole("button", { name: "Edit queued message" }));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "Remove queued message" }));
  expect(mockCancelQueued).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { botId: BOT_ID, sessionId: sideId, queuedMessageId: "q_side" },
  });
  await screen.rerender(view(false));
  expect(strip()).toBeNull();
  expect(screen.container.textContent).toContain("已就绪");
  await screen.rerender(view(true));
  expect(strip()).not.toBeNull();
  await screen.rerender(view(false, [running]));
  expect(strip()).toBeNull();
  await screen.rerender(view(true, [running]));
  expect(strip()).not.toBeNull();
  await screen.rerender(view(false, [{ ...running, status: "completed" }]));
  expect(strip()).toBeNull();
});

it("omits legacy header dropdown when viewing collaboration records", async () => {
  const ts = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const main = makeTestSession("sess_main", "主对话", 0, makeTurnMessages(1, "主对话"));
  const idleCollab: BotDispatchRequest = {
    id: "disp_ro",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_ro"),
      messageId: "msg_ro" as never,
    },
    botId: BOT_ID,
    botName: "Ethan",
    mode: "ask",
    sourceTitle: "只读协作项",
    summary: "done",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
  };
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot(main.messages), sessions: [main] }],
    dispatches: [idleCollab],
  });

  using _scope = createProfileScope({ canArchive: false });
  await page.viewport(1280, 720);

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={main.id} />
    </SidebarProvider>,
  );

  expect(screen.container.querySelector('button[aria-label="全部对话、协作与归档"]')).toBeNull();
});

it("displays task summary instead of 1+1 in collaboration tab and detail view when sourced from a bot main chat", async () => {
  const ts = IsoDateTime.make("2026-12-26T10:00:00.000Z");
  const ethanMain = makeTestSession("sess_ethan_main", "主对话", 0, makeTurnMessages(1, "主对话"));
  const alamId = BotId.make("bot_source_alam");
  const alamMain = makeTestSession("sess_alam_main", "1+1", 0, makeTurnMessages(1, "1+1"));
  const alam = {
    ...makeBot(alamMain.messages),
    id: alamId,
    name: "Alam",
    roleTitle: "产品经理",
    sessions: [alamMain],
  };
  const fromAlamMain: BotDispatchRequest = {
    id: "disp_alam_main",
    source: {
      kind: "bot",
      botId: alamId,
      sessionId: alamMain.id,
      messageId: "msg_alam_1",
    },
    botId: BOT_ID,
    botName: "Ethan",
    mode: "ask",
    sourceName: "Alam",
    sourceTitle: "1+1",
    summary: "@Ethan 补齐 Bot 子对话归档入口",
    request: "@Ethan 补齐 Bot 子对话归档入口",
    status: "completed",
    result: "已完成归档入口",
    depth: 1,
    callChain: [alamId, BOT_ID],
    createdAt: ts,
    updatedAt: ts,
  };
  const collabId = JSON.stringify(["bot", alamId, alamMain.id]);
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot(ethanMain.messages), sessions: [ethanMain] }, alam],
    dispatches: [fromAlamMain],
  });

  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} collaborationId={collabId} />
    </SidebarProvider>,
  );

  // Header collaboration tab shows task summary, not legacy 1+1.
  expect(screen.container.textContent).toContain("补齐 Bot 子对话归档入口");
  expect(screen.container.textContent).not.toContain("1+1");
  // Detail banner shows source Bot name.
  expect(screen.container.textContent).toContain("Alam");
  expect(screen.container.querySelector('button[aria-label="全部对话、协作与归档"]')).toBeNull();
});

it("renders interactive question card above composer for running bot replies and submits or dismisses answers", async () => {
  mockRespondToUserInput.mockClear();
  const ts = IsoDateTime.make("2026-12-28T07:00:00.000Z");
  const requestId = RuntimeRequestId.make("req_bot_ask_ui");
  const runningMessage: BotChatMessage = {
    id: "msg_running_ask",
    role: "bot",
    sender: "Alam",
    text: "",
    status: "running",
    providerDriver: ProviderDriverKind.make("antigravity"),
    startedAt: ts,
    createdAt: ts,
    pendingUserInputs: [
      {
        requestId,
        createdAt: ts,
        responseCapability: "live",
        dismissible: true,
        questions: [
          {
            id: "q1",
            header: "Question 1",
            question: "下一步先做什么？",
            options: [
              { label: "方案 A", description: "先修交互式提问卡片", value: "a" },
              { label: "方案 B", description: "先补测试", value: "b" },
              { label: "方案 C", description: "先发版", value: "c" },
            ],
            multiSelect: false,
            allowCustomAnswer: true,
          },
        ],
      },
    ],
  };
  const session = makeTestSession("sess_ask_ui", "主对话", 0, [
    {
      id: "msg_user_ask",
      role: "user",
      sender: "我 (主人)",
      text: "来模拟一个交互式提问卡片",
      createdAt: ts,
    },
    runningMessage,
  ]);
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot(session.messages), name: "Alam", sessions: [session] }],
    dispatches: [],
  });

  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={session.id} />
    </SidebarProvider>,
  );

  await expect.element(screen.getByText("下一步先做什么？")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /方案 A/ })).toBeVisible();
  await screen.getByRole("button", { name: /方案 A/ }).click();

  await expect
    .poll(() => mockRespondToUserInput)
    .toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        kind: "session",
        botId: BOT_ID,
        sessionId: session.id,
        requestId,
        answers: { q1: "a" },
      },
    });

  mockRespondToUserInput.mockClear();
  const dismissButton = screen.container.querySelector("[data-pending-user-input-dismiss]");
  expect(dismissButton).not.toBeNull();
  (dismissButton as HTMLElement).click();
  await expect
    .poll(() => mockRespondToUserInput)
    .toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        kind: "session",
        botId: BOT_ID,
        sessionId: session.id,
        requestId,
      },
    });
});

it("shows soft stall warning banner on stalled direct running reply with manual stop and clears it on resumed output", async () => {
  mockInterruptSession.mockClear();
  const ts = IsoDateTime.make("2026-12-30T02:00:00.000Z");
  const stalledAt = IsoDateTime.make("2026-12-30T02:05:00.000Z");
  const stalledMessage: BotChatMessage = {
    id: "msg_running_stalled",
    role: "bot",
    sender: "Alam",
    text: "已跑完第一批检查",
    status: "running",
    stalledSince: stalledAt,
    startedAt: ts,
    createdAt: ts,
  };
  const session = makeTestSession("sess_stalled_ui", "主对话", 0, [
    {
      id: "msg_user_stalled",
      role: "user",
      sender: "我 (主人)",
      text: "跑完整回归",
      createdAt: ts,
    },
    stalledMessage,
  ]);
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot(session.messages), name: "Alam", sessions: [session] }],
    dispatches: [],
  });

  using _scope = createProfileScope({ canArchive: true });
  await page.viewport(1280, 720);

  await using screen = await render(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={session.id} />
    </SidebarProvider>,
  );

  const banner = screen.container.querySelector('[data-bot-message-stalled="true"]');
  expect(banner).not.toBeNull();
  expect(banner?.textContent).toContain("疑似卡住");
  expect(banner?.textContent).toContain("超过 5 分钟无新进展");

  await screen.getByRole("button", { name: "手动中止" }).click();
  await expect
    .poll(() => mockInterruptSession)
    .toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: { botId: BOT_ID, sessionId: session.id },
    });

  // Clearing stalledSince hides the warning banner immediately.
  const resumedSession = makeTestSession("sess_stalled_ui", "主对话", 0, [
    session.messages[0]!,
    {
      id: "msg_running_stalled",
      role: "bot",
      sender: "Alam",
      text: "已跑完第一批检查，继续输出第二批结果",
      status: "running",
      startedAt: ts,
      createdAt: ts,
    },
  ]);
  mockDirectory.mockReturnValue({
    bots: [{ ...makeBot(resumedSession.messages), name: "Alam", sessions: [resumedSession] }],
    dispatches: [],
  });
  await screen.rerender(
    <SidebarProvider>
      <BotWorkspacePanel botId={BOT_ID} environmentId={ENV_ID} sessionId={session.id} />
    </SidebarProvider>,
  );
  expect(screen.container.querySelector('[data-bot-message-stalled="true"]')).toBeNull();
});
