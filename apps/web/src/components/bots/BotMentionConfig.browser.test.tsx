import {
  BotId,
  BotSessionId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  IsoDateTime,
  type BotRecord,
  type BotSession,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { setUserProfile } from "../../state/userProfile";
import {
  ComposerContextActionsContext,
  ComposerContextReferenceChip,
  EMPTY_COMPOSER_CONTEXT_RECORDS,
} from "../composerContextPresentation";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { SidebarProvider } from "../ui/sidebar";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { ToastProvider } from "../ui/toast";

const ENV_ID = EnvironmentId.make("env-mention-test");
const mockDirectory = vi.fn<
  () => {
    readonly bots: ReadonlyArray<BotRecord>;
    readonly dispatches: ReadonlyArray<never>;
    readonly loaded: boolean;
  }
>();
const mockDeleteBot = vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
const mockConfirmDialog = vi.fn<() => Promise<boolean>>(async () => true);

vi.mock("./botMentions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./botMentions")>();
  return {
    ...actual,
    useBotDirectory: () => mockDirectory(),
  };
});

vi.mock("../../confirmDialog", () => ({
  requestConfirmDialog: () => mockConfirmDialog(),
}));

vi.mock("../../hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useSettings")>();
  return {
    ...actual,
    useEnvironmentSettings: () => DEFAULT_UNIFIED_SETTINGS,
  };
});

vi.mock("../../state/environments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/environments")>();
  return {
    ...actual,
    usePrimaryEnvironmentId: () => ENV_ID,
    useEnvironmentProviders: () => new Map([[ENV_ID, []]]),
  };
});

vi.mock("../../state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/server")>();
  const allow = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      sendBotMessage: { ...actual.serverEnvironment.sendBotMessage, permissionAtom: () => allow },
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
        permissionAtom: () => allow,
      },
      upsertBotMemory: {
        ...actual.serverEnvironment.upsertBotMemory,
        permissionAtom: () => allow,
      },
      clearBotEvolvedSoul: {
        ...actual.serverEnvironment.clearBotEvolvedSoul,
        permissionAtom: () => allow,
      },
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: { label?: string }) => {
    if (cmd?.label === "environment-data:server:bot:delete") return mockDeleteBot;
    return vi.fn(async () => ({ _tag: "Success" as const, value: {} }));
  },
}));

import { BotDetailsDrawerHost } from "./BotDetailsDrawerHost";
import { closeBotInspector } from "./botInspectorStore";
import { formatBotMention } from "./botMentions";
import { BotPromptEditor } from "./BotPromptEditor";
import { BotWorkspacePanel } from "./BotWorkspacePanel";

function makeBot(input: {
  id: string;
  name: string;
  roleTitle: string;
  soul: string;
  mentionToken: string;
  avatarColor: string;
  sessions?: BotSession[];
}): BotRecord & { readonly mentionToken: string } {
  const createdAt = IsoDateTime.make("2026-12-20T09:00:00.000Z");
  return {
    id: BotId.make(input.id),
    name: input.name,
    roleTitle: input.roleTitle,
    soul: input.soul,
    mentionToken: input.mentionToken,
    avatarColor: input.avatarColor,
    primaryModel: "replay-dev",
    paused: false,
    workspaceDir: `C:/Users/test/.t3/bots/${input.id}`,
    knowledgeFiles: [],
    triggers: [{ id: "manual", label: "手动 / @提及触发", kind: "manual", enabled: true }],
    memories: [],
    messages: [],
    ...(input.sessions ? { sessions: input.sessions } : {}),
    createdAt,
    updatedAt: createdAt,
  };
}

function setup() {
  const createdAt = IsoDateTime.make("2026-12-20T09:00:00.000Z");
  const session: BotSession = {
    id: BotSessionId.make("sess_alam_1"),
    title: "默认对话",
    messages: [
      {
        id: "msg_user_1",
        role: "user",
        sender: "user",
        text: "请让 @Daisy 一起核查口径",
        status: "completed",
        createdAt,
      },
    ],
    createdAt,
    updatedAt: createdAt,
  };
  const alam = makeBot({
    id: "bot_alam",
    name: "Alam",
    roleTitle: "产品经理",
    soul: "负责需求收敛与体验把关。",
    mentionToken: "bmn_alam",
    avatarColor: "#2563eb",
    sessions: [session],
  });
  const daisy = makeBot({
    id: "bot_daisy",
    name: "Daisy",
    roleTitle: "数据治理",
    soul: "负责指标口径与数据质量检查。",
    mentionToken: "bmn_daisy",
    avatarColor: "#16a34a",
  });
  closeBotInspector();
  mockDeleteBot.mockClear();
  mockConfirmDialog.mockReset();
  mockConfirmDialog.mockResolvedValue(true);
  mockDirectory.mockReturnValue({ bots: [alam, daisy], dispatches: [], loaded: true });
  setUserProfile({ displayName: "Test User", imageUrl: null });
  return { alam, daisy };
}

function ProjectComposerHarness({ initialValue }: { readonly initialValue: string }) {
  const [value, setValue] = useState(initialValue);
  const [cursor, setCursor] = useState(initialValue.length);
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  return (
    <ToastProvider>
      <SharedTooltipProvider>
        <ComposerContextActionsContext
          value={{
            environmentId: ENV_ID,
            expandImage: () => {},
            expandVideo: () => {},
            openFile: () => {},
            openMention: () => {},
            openPullRequest: () => {},
          }}
        >
          <ComposerPromptEditorTiptap
            editorRef={editorRef}
            value={value}
            cursor={cursor}
            contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
            skills={[]}
            disabled={false}
            placeholder="Type a message"
            ariaLabel="Project composer"
            onChange={(nextValue, collapsed) => {
              setValue(nextValue);
              setCursor(collapsed);
            }}
            onPaste={() => {}}
          />
          <output data-testid="draft-value">{value}</output>
          <BotDetailsDrawerHost />
        </ComposerContextActionsContext>
      </SharedTooltipProvider>
    </ToastProvider>
  );
}

it("opens the right-side BotDetailsDrawer on single click in composer and preserves draft on close", async () => {
  const { daisy } = setup();
  const initialValue = `输出问题清单 ${formatBotMention(daisy)}`;
  await using screen = await render(<ProjectComposerHarness initialValue={initialValue} />);

  const chip = screen.getByRole("button", { name: "查看 Daisy 配置" });
  await userEvent.click(chip);

  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog.getByLabelText("Bot 名称")).toHaveValue("Daisy");
  await expect.element(dialog.getByLabelText("角色头衔")).toHaveValue("数据治理");

  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(screen.getByTestId("draft-value")).toHaveTextContent(initialValue);
});

it("does not open the drawer when pointer drags across a bot mention chip", async () => {
  const { daisy } = setup();
  const initialValue = `输出问题清单 ${formatBotMention(daisy)} 结尾`;
  await using screen = await render(<ProjectComposerHarness initialValue={initialValue} />);

  const button = screen.getByRole("button", { name: "查看 Daisy 配置" }).element();
  const rect = button.getBoundingClientRect();
  const startX = rect.left + 4;
  const startY = rect.top + rect.height / 2;
  button.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      pointerId: 1,
      clientX: startX,
      clientY: startY,
    }),
  );
  button.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      button: 0,
      pointerId: 1,
      clientX: startX + 24,
      clientY: startY,
    }),
  );
  button.dispatchEvent(
    new PointerEvent("pointerup", {
      bubbles: true,
      button: 0,
      pointerId: 1,
      clientX: startX + 24,
      clientY: startY,
    }),
  );
  button.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      button: 0,
      detail: 1,
      clientX: startX + 24,
      clientY: startY,
    }),
  );

  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("shows a warning toast when clicking a stale deleted bot mention chip", async () => {
  setup();
  await using screen = await render(
    <ToastProvider>
      <SharedTooltipProvider>
        <ComposerContextActionsContext
          value={{
            environmentId: ENV_ID,
            expandImage: () => {},
            expandVideo: () => {},
            openFile: () => {},
            openMention: () => {},
            openPullRequest: () => {},
          }}
        >
          <ComposerContextReferenceChip
            kind="bot"
            contextId="bot:bmn_deleted"
            label="@OldBot"
            environmentId={ENV_ID}
          />
          <BotDetailsDrawerHost />
        </ComposerContextActionsContext>
      </SharedTooltipProvider>
    </ToastProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "查看 OldBot 配置" }));
  await expect.element(page.getByText("该 Bot 不存在或已删除")).toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("opens Daisy's overlay drawer on top of Alam's docked drawer without mixing configs or ids", async () => {
  await page.viewport(1280, 800);
  const { alam, daisy } = setup();
  await using screen = await render(
    <ToastProvider>
      <SharedTooltipProvider>
        <SidebarProvider>
          <BotWorkspacePanel
            botId={alam.id}
            environmentId={ENV_ID}
            sessionId={BotSessionId.make("sess_alam_1")}
            initialInspectorOpen
          />
          <BotDetailsDrawerHost />
        </SidebarProvider>
      </SharedTooltipProvider>
    </ToastProvider>,
  );

  const docked = screen.getByRole("complementary", { name: "Bot 配置与详情" });
  await expect.element(docked.getByLabelText("Bot 名称")).toHaveValue("Alam");

  await userEvent.click(screen.getByRole("button", { name: "查看 Daisy 配置" }));

  const overlay = page.getByRole("dialog");
  await expect.element(overlay).toBeVisible();
  await expect.element(overlay.getByLabelText("Bot 名称")).toHaveValue("Daisy");

  // Both drawers are mounted simultaneously (background docked panel is inert under the sheet);
  // ensure form input IDs do not collide and Alam's input value remains untouched.
  const dockedInput = document.querySelector<HTMLInputElement>(
    "aside[aria-label='Bot 配置与详情'] input[id$='-name-input']",
  );
  expect(dockedInput?.value).toBe("Alam");
  const allNameInputs = Array.from(document.querySelectorAll("input[id$='-name-input']"));
  expect(new Set(allNameInputs.map((el) => el.id)).size).toBe(allNameInputs.length);

  await userEvent.click(overlay.getByRole("button", { name: "关闭详情" }));
  await expect.element(overlay).not.toBeInTheDocument();
  await expect.element(docked).toBeVisible();
  await expect.element(docked.getByLabelText("Bot 名称")).toHaveValue("Alam");

  // Header avatar button still toggles Alam's own docked drawer cleanly.
  await userEvent.click(screen.getByRole("button", { name: /Alam/ }));
  await expect.element(docked).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Alam/ }));
  await expect.element(screen.getByRole("complementary", { name: "Bot 配置与详情" })).toBeVisible();

  // Clicking @Daisy directly inside Alam's BotPromptEditor composer opens Daisy's config, not Alam's.
  const composer = screen.getByRole("textbox", { name: "Bot 消息" });
  await userEvent.type(composer, "@Dai");
  await expect.element(page.getByRole("option", { name: /Daisy/ })).toBeVisible();
  await userEvent.click(page.getByRole("option", { name: /Daisy/ }));
  await userEvent.click(composer.getByRole("button", { name: "查看 Daisy 配置" }));
  const composerOverlay = page.getByRole("dialog");
  await expect.element(composerOverlay).toBeVisible();
  await expect.element(composerOverlay.getByLabelText("Bot 名称")).toHaveValue("Daisy");
  await userEvent.keyboard("{Escape}");
  await expect.element(composerOverlay).not.toBeInTheDocument();
  void daisy;
});

it("closes the overlay drawer cleanly after deleting the inspected bot", async () => {
  const { daisy } = setup();
  const initialValue = `协同 ${formatBotMention(daisy)}`;
  await using screen = await render(<ProjectComposerHarness initialValue={initialValue} />);

  await userEvent.click(screen.getByRole("button", { name: "查看 Daisy 配置" }));
  const overlay = page.getByRole("dialog");
  await expect.element(overlay).toBeVisible();

  await userEvent.click(overlay.getByRole("button", { name: "删除此 Bot" }));
  await expect.element(overlay).not.toBeInTheDocument();
  expect(mockDeleteBot).toHaveBeenCalledWith({
    environmentId: ENV_ID,
    input: { id: daisy.id },
  });
});

it("renders @Bot labels without truncation in composers and standalone user message bubbles", async () => {
  const { alam, daisy } = setup();
  const initialValue = `${formatBotMention(daisy)}`;
  await using screen = await render(
    <ToastProvider>
      <SharedTooltipProvider>
        <ComposerContextActionsContext
          value={{
            environmentId: ENV_ID,
            expandImage: () => {},
            expandVideo: () => {},
            openFile: () => {},
            openMention: () => {},
            openPullRequest: () => {},
          }}
        >
          <div data-testid="project-composer-wrap" className="w-80">
            <ComposerPromptEditorTiptap
              editorRef={{ current: null }}
              value={initialValue}
              cursor={initialValue.length}
              contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
              skills={[]}
              disabled={false}
              placeholder="Type a message"
              ariaLabel="Project composer"
              onChange={() => {}}
              onPaste={() => {}}
            />
          </div>
          <div data-testid="bot-composer-wrap" className="w-80">
            <BotPromptEditor
              botId={alam.id}
              bots={[alam, daisy]}
              value={initialValue}
              onChange={() => {}}
              onSend={() => {}}
              disabled={false}
            />
          </div>
          <div className="flex flex-col items-end gap-2">
            <div
              data-testid="single-bot-bubble"
              data-user-message-bubble=""
              className="relative min-w-0 max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground ring-1 ring-inset ring-message-border"
            >
              <ComposerContextReferenceChip
                kind="bot"
                contextId={`bot:${alam.mentionToken}`}
                label={`@${alam.name}`}
                environmentId={ENV_ID}
              />
            </div>
            <div
              data-testid="long-bot-bubble"
              data-user-message-bubble=""
              className="relative min-w-0 max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground ring-1 ring-inset ring-message-border"
            >
              请协同{" "}
              <ComposerContextReferenceChip
                kind="bot"
                contextId={`bot:${daisy.mentionToken}`}
                label={`@${daisy.name}`}
                environmentId={ENV_ID}
              />{" "}
              核对本季度核心指标口径、字段血缘与异常波动归因
            </div>
          </div>
        </ComposerContextActionsContext>
      </SharedTooltipProvider>
    </ToastProvider>,
  );

  const assertNotTruncated = (label: HTMLElement, context: string) => {
    expect(
      label.scrollWidth,
      `${context} should not truncate "${label.textContent}"`,
    ).toBeLessThanOrEqual(label.clientWidth);
  };

  const composerLabel = screen
    .getByTestId("project-composer-wrap")
    .element()
    .querySelector<HTMLElement>('[data-slot="context-chip-label"]')!;
  assertNotTruncated(composerLabel, "project composer");

  const botComposerLabel = screen
    .getByTestId("bot-composer-wrap")
    .element()
    .querySelector<HTMLElement>('[data-slot="context-chip-label"]')!;
  assertNotTruncated(botComposerLabel, "bot composer");

  const bubbleLabel = screen
    .getByTestId("single-bot-bubble")
    .element()
    .querySelector<HTMLElement>('[data-slot="context-chip-label"]')!;
  assertNotTruncated(bubbleLabel, "single-bot user bubble");

  const longBubbleLabel = screen
    .getByTestId("long-bot-bubble")
    .element()
    .querySelector<HTMLElement>('[data-slot="context-chip-label"]')!;
  assertNotTruncated(longBubbleLabel, "long user bubble");
});
