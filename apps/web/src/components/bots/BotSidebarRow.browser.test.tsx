import {
  BotId,
  BotSessionId,
  IsoDateTime,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type BotDispatchRequest,
  type BotRecord,
  type BotSession,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { botConversationList } from "./botConversations";
import { BotSidebarRow } from "./BotSidebarRow";

const BOT_ID = BotId.make("bot_alam");

function makeSession(id: string, title: string, minute: number): BotSession {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    id: BotSessionId.make(id),
    title,
    messages: [],
    createdAt: IsoDateTime.make(`2026-12-24T09:${pad(minute)}:00.000Z`),
    updatedAt: IsoDateTime.make(`2026-12-24T10:${pad(minute)}:00.000Z`),
  };
}

function makeBot(sessions: readonly BotSession[]): BotRecord {
  const now = IsoDateTime.make("2026-12-24T09:00:00.000Z");
  return {
    id: BOT_ID,
    name: "Alam",
    roleTitle: "MX产品经理",
    avatarColor: "#0f766e",
    soul: "负责 MX Code 需求收敛。",
    primaryModel: "gemini-4-hydrogen",
    paused: false,
    workspaceDir: "/tmp/bot-alam",
    knowledgeFiles: [],
    triggers: [],
    memories: [],
    messages: [],
    sessions: [...sessions],
    createdAt: now,
    updatedAt: now,
  };
}

it("excludes main conversation from sub-list, caps at 5 recent sub-items, keeps selected exposed, and resets on collapse", async () => {
  const main = makeSession("sess_main", "1+1", 0);
  const sides = Array.from({ length: 7 }, (_, i) =>
    makeSession(`sess_${i + 1}`, `支线 ${i + 1}`, i + 1),
  );
  const sessions = [main, ...sides];
  const bot = makeBot(sessions);
  const conversations = botConversationList(sessions, []);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="最近动态"
        latestAt={IsoDateTime.make("2026-12-24T10:07:00.000Z")}
        dispatches={[]}
        conversations={conversations}
        directory={[bot]}
        projects={new Map()}
        selectedId="sess_1"
        onOpenConversation={vi.fn()}
        active
        onOpen={vi.fn()}
      />
    </ul>,
  );

  expect(screen.container.textContent).toContain("支线 1");
  expect(screen.container.textContent).not.toContain("支线 7");
  // Viewing a sub-conversation keeps the main card clickable without aria-current="page".
  const mainCardButton = screen.container.querySelector("li > div > button")!;
  expect(mainCardButton.getAttribute("aria-current")).toBeNull();

  // Hover the main card: action controls reveal in Row 1 without overlapping the subtitle row.
  await userEvent.hover(mainCardButton);
  const expandRowButton = screen.getByRole("button", { name: "对话列表 · Alam" });
  const expandRect = expandRowButton.element().getBoundingClientRect();
  const subtitleRowRect = mainCardButton.querySelector("span.mt-0\\.5")?.getBoundingClientRect();
  expect(subtitleRowRect).toBeTruthy();
  expect(expandRect.bottom).toBeLessThanOrEqual((subtitleRowRect?.top ?? 0) + 2);
  await userEvent.click(expandRowButton);

  // Main session (1+1) is never duplicated in the sub-list.
  expect(screen.container.querySelector("ul ul")?.textContent).not.toContain("1+1");
  // Top 5 (支线 7..3) + out-of-window selected (支线 1) = 6 visible, 1 hidden (支线 2).
  await expect.element(screen.getByRole("button", { name: /支线 7/ })).toBeVisible();
  const selectedSub = screen.getByRole("button", { name: /支线 1/ });
  await expect.element(selectedSub).toBeVisible();
  await expect.element(selectedSub).toHaveAttribute("aria-current", "page");
  expect(screen.container.textContent).not.toContain("支线 2");

  const showMoreBtn = screen.getByRole("button", { name: "展开其余 1 条" });
  await userEvent.click(showMoreBtn);
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  const collapseBtn = screen.getByRole("button", { name: "收起" });
  await userEvent.click(collapseBtn);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开其余 1 条" })).toBeVisible();

  // Expand all, then collapse and reopen the Bot row: show-more state resets cleanly.
  await userEvent.click(screen.getByRole("button", { name: "展开其余 1 条" }));
  await expect.element(screen.getByRole("button", { name: /支线 2/ })).toBeVisible();

  await userEvent.click(expandRowButton);
  await userEvent.click(expandRowButton);
  expect(screen.container.textContent).not.toContain("支线 2");
  await expect.element(screen.getByRole("button", { name: "展开其余 1 条" })).toBeVisible();
});

it("hides expand arrow when a bot only has its main conversation", async () => {
  const main = makeSession("sess_main", "主对话", 0);
  const bot = makeBot([main]);
  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="最近动态"
        latestAt={IsoDateTime.make("2026-12-24T10:00:00.000Z")}
        dispatches={[]}
        conversations={botConversationList([main], [])}
        directory={[bot]}
        projects={new Map()}
        selectedId="sess_main"
        onOpenConversation={vi.fn()}
        active
        onOpen={vi.fn()}
      />
    </ul>,
  );

  expect(screen.container.querySelector('button[aria-label="对话列表 · Alam"]')).toBeNull();
  expect(screen.container.querySelector("li > div > button")?.getAttribute("aria-current")).toBe(
    "page",
  );
});

it("separates running info ring from unread success dot, preserves collab timestamps, and resets cleanly", async () => {
  const nowIso = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const main = makeSession("sess_main", "主对话", 0);
  const runningSide: BotSession = {
    ...makeSession("sess_side_run", "子任务讨论", 5),
    messages: [
      {
        id: "m_run",
        role: "bot",
        sender: "Alam",
        text: "",
        status: "running",
        createdAt: nowIso,
        startedAt: nowIso,
      },
    ],
  };
  const unreadSide = makeSession("sess_side_unread", "未读结果讨论", 4);
  const collabDispatch: BotDispatchRequest = {
    id: "disp_collab",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_1"),
      messageId: "msg_1" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: "一个非常非常长的协作会话标题用来测试截断后是否还能保住标签和时间",
    summary: "协作",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: IsoDateTime.make("2026-12-25T09:00:00.000Z"),
    updatedAt: IsoDateTime.make("2026-12-25T09:30:00.000Z"),
  };
  const botRunning = makeBot([main, runningSide, unreadSide]);
  const conversations = botConversationList(botRunning.sessions!, [collabDispatch]);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={botRunning}
        summary="上轮摘要"
        latestAt={nowIso}
        dispatches={[collabDispatch]}
        conversations={conversations}
        directory={[botRunning]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        unreadCount={2}
        unreadConversationIds={new Set([unreadSide.id])}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );

  expect(screen.container.textContent).toContain("子任务讨论");
  expect(screen.container.textContent).toContain("未读结果讨论");
  // Main card shows running blue ring, NO unread dot on avatar, and deep-green white-text unread badge for the total unread count alongside the sub-row green dot.
  expect(screen.container.querySelector('[data-avatar-status="running"]')?.className).toContain(
    "ring-info",
  );
  expect(screen.container.querySelector('[data-avatar-unread="true"]')).toBeNull();
  const rowUnread = screen.container.querySelector('[data-row-unread="true"]');
  expect(rowUnread).not.toBeNull();
  expect(rowUnread?.className).toContain("bg-success-solid");
  expect(rowUnread?.className).toContain("text-success-solid-foreground");
  expect(rowUnread?.textContent).toBe("2");

  const mainCardButton = screen.container.querySelector("li > div > button")!;
  await userEvent.hover(mainCardButton);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));

  // Running sub-conversation shows blue gap ring; unread sub-conversation shows green dot.
  const runBtn = screen.getByRole("button", { name: /子任务讨论/ });
  const unreadBtn = screen.getByRole("button", { name: /未读结果讨论/ });
  const runIcon = runBtn.element().querySelector('[data-conversation-status="running"]');
  const unreadIcon = unreadBtn.element().querySelector('[data-conversation-status="unread"]');
  expect(runIcon).not.toBeNull();
  expect(runIcon?.className).toContain("text-info");
  expect(unreadIcon).not.toBeNull();
  expect(unreadIcon?.querySelector(".bg-success")).not.toBeNull();

  // Collaboration row keeps BOTH the 协作 badge and a non-empty timestamp right column.
  const collabBtn = screen.getByRole("button", { name: /一个非常非常长的协作会话标题/ });
  expect(collabBtn.element().textContent).toContain("协作");
  const collabTimeSpan = collabBtn.element().lastElementChild;
  expect(collabTimeSpan?.textContent?.trim().length).toBeGreaterThan(0);
  expect(collabTimeSpan?.textContent?.trim()).not.toBe("协作");

  // Completing/stopping the running message clears BOTH main card and sub-row running rings cleanly.
  const settledSide: BotSession = {
    ...runningSide,
    messages: [{ ...runningSide.messages[0]!, status: "interrupted", completedAt: nowIso }],
  };
  const settledBot = makeBot([main, settledSide, unreadSide]);
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={settledBot}
        summary="上轮摘要"
        latestAt={nowIso}
        dispatches={[collabDispatch]}
        conversations={botConversationList(settledBot.sessions!, [collabDispatch])}
        directory={[settledBot]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        unreadCount={0}
        unreadConversationIds={new Set()}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  expect(screen.container.querySelector('[data-avatar-status="running"]')).toBeNull();
  expect(screen.container.querySelector('[data-row-unread="true"]')).toBeNull();
  expect(screen.container.querySelector('[data-conversation-status="running"]')).toBeNull();
  expect(screen.container.querySelector('[data-conversation-status="unread"]')).toBeNull();

  // Stalled running sub-conversation renders warning avatar ring, warning subtitle, and warning sub-row icon; clears on resume.
  const stalledSide: BotSession = {
    ...runningSide,
    messages: [
      {
        ...runningSide.messages[0]!,
        status: "running",
        stalledSince: IsoDateTime.make("2026-12-25T10:05:00.000Z"),
      },
    ],
  };
  const stalledBot = makeBot([main, stalledSide, unreadSide]);
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={stalledBot}
        summary="上轮摘要"
        latestAt={nowIso}
        dispatches={[collabDispatch]}
        conversations={botConversationList(stalledBot.sessions!, [collabDispatch])}
        directory={[stalledBot]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        unreadCount={0}
        unreadConversationIds={new Set()}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  expect(screen.container.querySelector('[data-avatar-status="stalled"]')?.className).toContain(
    "ring-warning",
  );
  expect(screen.container.textContent).toContain("疑似卡住（超过 5 分钟无新进展）");
  const stalledSubIcon = screen.container.querySelector('[data-conversation-status="stalled"]');
  expect(stalledSubIcon).not.toBeNull();
  expect(stalledSubIcon?.className).toContain("text-warning");

  // Clearing stalledSince restores blue running ring and spinning sub-row icon.
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={botRunning}
        summary="上轮摘要"
        latestAt={nowIso}
        dispatches={[collabDispatch]}
        conversations={botConversationList(botRunning.sessions!, [collabDispatch])}
        directory={[botRunning]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        unreadCount={0}
        unreadConversationIds={new Set()}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  expect(screen.container.querySelector('[data-avatar-status="stalled"]')).toBeNull();
  expect(screen.container.querySelector('[data-avatar-status="running"]')).not.toBeNull();
  expect(screen.container.querySelector('[data-conversation-status="stalled"]')).toBeNull();
  expect(screen.container.querySelector('[data-conversation-status="running"]')).not.toBeNull();
});

it("renders A0/A3 provider badges on main cards, dims paused avatars without ||, handles single/missing states, and omits badges on sub-conversations", async () => {
  const main = makeSession("sess_main", "主对话", 0);
  const side = makeSession("sess_side", "支线讨论", 1);
  const pausedBot = { ...makeBot([main, side]), name: "Cody", paused: true };
  const conversations = botConversationList([main, side], []);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={pausedBot}
        summary="已暂停"
        latestAt={IsoDateTime.make("2026-12-25T10:00:00.000Z")}
        now={Date.parse("2026-12-25T10:00:00.000Z")}
        providerBadge={{
          kind: "provider",
          instanceId: ProviderInstanceId.make("antigravity_3"),
          driverKind: ProviderDriverKind.make("antigravity"),
          displayName: "Antigravity 3",
          accentColor: undefined,
          acpRegistryAgentId: undefined,
          acpRegistryIconUrl: undefined,
          shortLabel: "A3",
          unavailable: false,
          statusReason: null,
          fiveHourRemainingPercent: 72,
          fiveHourResetsAt: undefined,
          weeklyRemainingPercent: null,
          weeklyResetsAt: undefined,
          quotaUnavailableReason: null,
          tone: null,
        }}
        dispatches={[]}
        conversations={conversations}
        directory={[pausedBot]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );

  // Main card shows A3 badge dimmed with paused avatar and NO || pause icon.
  const badge = screen.container.querySelector<HTMLElement>(
    '[data-bot-provider-badge="provider"]',
  )!;
  expect(badge.getAttribute("data-bot-provider-label")).toBe("A3");
  expect(badge.textContent).toContain("A3");
  expect(badge.className).toContain("grayscale");
  expect(screen.container.querySelector(".lucide-pause")).toBeNull();
  await userEvent.hover(badge);
  await vi.waitFor(() => {
    const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
    expect(popup?.textContent).toContain("Antigravity 3");
    expect(popup?.textContent).toContain("72%");
  });
  await userEvent.unhover(badge);

  // Sub-conversations never carry provider badges.
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Cody" }));
  expect(screen.container.querySelector("ul ul [data-bot-provider-badge]")).toBeNull();

  // Single-account renders icon only (no short label).
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={{ ...pausedBot, paused: false }}
        summary="正常"
        latestAt={IsoDateTime.make("2026-12-25T10:00:00.000Z")}
        providerBadge={{
          kind: "provider",
          instanceId: ProviderInstanceId.make("codex"),
          driverKind: ProviderDriverKind.make("codex"),
          displayName: "Codex",
          accentColor: undefined,
          acpRegistryAgentId: undefined,
          acpRegistryIconUrl: undefined,
          shortLabel: null,
          unavailable: false,
          statusReason: null,
          fiveHourRemainingPercent: null,
          fiveHourResetsAt: undefined,
          weeklyRemainingPercent: null,
          weeklyResetsAt: undefined,
          quotaUnavailableReason: null,
          tone: null,
        }}
        dispatches={[]}
        conversations={conversations}
        directory={[pausedBot]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  const singleBadge = screen.container.querySelector<HTMLElement>(
    '[data-bot-provider-badge="provider"]',
  )!;
  expect(singleBadge.getAttribute("data-bot-provider-label")).toBeNull();
  expect(singleBadge.textContent?.trim()).toBe("");
  await userEvent.hover(singleBadge);
  await vi.waitFor(() => {
    const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
    expect(popup?.textContent).toContain("暂无额度数据");
  });
  await userEvent.unhover(singleBadge);

  // Unconfigured shows restrained placeholder.
  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={{ ...pausedBot, paused: false }}
        summary="未配"
        latestAt={IsoDateTime.make("2026-12-25T10:00:00.000Z")}
        providerBadge={{ kind: "unconfigured" }}
        dispatches={[]}
        conversations={conversations}
        directory={[pausedBot]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  const placeholder = screen.container.querySelector<HTMLElement>(
    '[data-bot-provider-badge="unconfigured"]',
  )!;
  expect(placeholder.getAttribute("data-bot-provider-unavailable")).toBe("true");
  await userEvent.hover(placeholder);
  await vi.waitFor(() => {
    const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
    expect(popup?.textContent).toContain("未配置提供方");
  });
});

it("renders concise source-based live running status with trailing queue count and keeps critical states factual", async () => {
  const nowIso = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const nowDt = DateTime.makeUnsafe("2026-12-25T10:00:00.000Z");
  const alam = makeBot([]);
  const ethan = {
    ...makeBot([]),
    id: BotId.make("bot_ethan"),
    name: "Ethan",
    roleTitle: "开发工程师",
    soul: "负责全栈研发与测试。",
  };
  const runningDispatch: BotDispatchRequest = {
    id: "disp_run",
    source: {
      kind: "bot",
      botId: alam.id,
      messageId: "msg_1",
    },
    botId: ethan.id,
    botName: "Ethan",
    mode: "handoff",
    summary: "修复状态文案",
    status: "running",
    startedAt: nowIso,
    turnItems: [
      {
        id: TurnItemId.make("item_cmd_1"),
        threadId: ThreadId.make("thread_1"),
        runId: RunId.make("run_1"),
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
        type: "command_execution",
        input: "vp test run packages/shared/src/botWorkStatus.test.ts",
      },
    ],
    depth: 1,
    callChain: [alam.id, ethan.id],
    createdAt: nowIso,
  };
  const queuedDispatch: BotDispatchRequest = {
    ...runningDispatch,
    id: "disp_q",
    source: {
      kind: "bot",
      botId: alam.id,
      sessionId: BotSessionId.make("sess_q"),
      messageId: "msg_q",
    },
    queueAheadCount: 1,
    status: "queued",
    turnItems: undefined,
  };

  const row = (dispatches: readonly BotDispatchRequest[]) => (
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="上轮已完成"
        latestAt={nowIso}
        dispatches={dispatches}
        conversations={botConversationList([], dispatches)}
        directory={[alam, ethan]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>
  );
  await using screen = await render(row([runningDispatch, queuedDispatch]));

  await expect.element(screen.getByText("正在执行来自 Alam 的任务（另有 1 项排队）")).toBeVisible();
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Ethan" }));
  const queued = screen.getByRole("img", { name: /queued/ });
  expect(queued.elements()).toHaveLength(1);
  await userEvent.hover(queued);
  await vi.waitFor(() => {
    expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toContain("1 ahead");
  });
  expect(screen.container.textContent).not.toContain("在跑测试验手感");
  expect(screen.container.textContent).not.toContain("正在思考并执行步骤");

  const waitingRow = queued.element().closest("button")!;
  await screen.rerender(
    row([
      { ...runningDispatch, status: "failed" },
      { ...queuedDispatch, status: "running" },
    ]),
  );
  expect(queued.elements()).toHaveLength(0);
  expect(waitingRow.querySelector('[data-conversation-status="running"]')).not.toBeNull();
  expect(screen.container.textContent).not.toContain("另有");
  await screen.rerender(row([{ ...runningDispatch, status: "needs_confirmation" }]));
  await expect.element(screen.getByText("等待你确认一条协作请求")).toBeVisible();

  await screen.rerender(
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="上轮已完成"
        latestAt={nowIso}
        dispatches={[{ ...runningDispatch, status: "completed" }]}
        conversations={[]}
        directory={[alam, ethan]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );
  await expect.element(screen.getByText("上轮已完成")).toBeVisible();
});

it("keeps the opened result in place until leaving it and hides a cancelled branch", async () => {
  const main = makeSession("main", "Main", 0);
  const side = makeSession("side", "Branch result", 1);
  const open = vi.fn();
  const view = (queued: boolean, unread: boolean, selectedId?: string) => {
    const branch = {
      ...side,
      queuedMessages: queued
        ? [
            {
              id: "q",
              sender: "Owner",
              text: "Task",
              createdAt: side.createdAt,
              queueAheadCount: 2,
            },
          ]
        : [],
    };
    const bot = makeBot([main, branch]);
    return (
      <ul>
        <BotSidebarRow
          bot={bot}
          summary="Test"
          latestAt={side.updatedAt}
          dispatches={[]}
          conversations={botConversationList([main, branch], [])}
          directory={[bot]}
          projects={new Map()}
          selectedId={selectedId}
          unreadConversationIds={new Set(unread ? [side.id] : [])}
          onOpenConversation={open}
          active={!!selectedId}
          onOpen={vi.fn()}
        />
      </ul>
    );
  };
  await using screen = await render(view(true, false));
  const row = screen.getByRole("button", { name: /Branch result/ });
  expect(row.element().querySelector('[data-conversation-status="queued"]')).not.toBeNull();
  await screen.rerender(view(false, false));
  expect(row.elements()).toHaveLength(0);
  await screen.rerender(view(false, true));
  const original = row.element();
  await userEvent.click(row);
  expect(open).toHaveBeenCalledOnce();
  await screen.rerender(view(false, false, side.id));
  expect(row.element()).toBe(original);
  await expect.element(row).toHaveAttribute("aria-current", "page");
  await screen.rerender(view(false, false, main.id));
  expect(row.elements()).toHaveLength(0);
});

it("supports hover and context-menu archiving on sub-rows, blocks busy rows, hides in read-only mode, and exposes batch archive only when eligible items exist", async () => {
  const ts = IsoDateTime.make("2026-12-25T10:00:00.000Z");
  const userMsg = { id: "m_u", role: "user" as const, sender: "Owner", text: "hi", createdAt: ts };
  const main: BotSession = { ...makeSession("main", "主对话", 0), messages: [userMsg] };
  const idleSide: BotSession = { ...makeSession("idle_side", "已读支线", 2), messages: [userMsg] };
  const unreadSide: BotSession = {
    ...makeSession("unread_side", "未读支线", 3),
    messages: [userMsg],
  };
  const runningSide: BotSession = {
    ...makeSession("running_side", "运行中支线", 4),
    messages: [
      userMsg,
      { id: "m_r", role: "bot", sender: "Alam", text: "", status: "running", createdAt: ts },
    ],
  };
  const emptySide = makeSession("empty_side", "空白支线", 1);
  const doneCollab: BotDispatchRequest = {
    id: "disp_done",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_done"),
      messageId: "msg_done" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: "已完协作",
    summary: "done",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
  };
  const confirmCollab: BotDispatchRequest = {
    ...doneCollab,
    id: "disp_confirm",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_confirm"),
      messageId: "msg_confirm" as never,
    },
    sourceTitle: "待确认协作",
    status: "needs_confirmation",
  };
  const bot = makeBot([main, idleSide, unreadSide, runningSide, emptySide]);
  const conversations = botConversationList(bot.sessions!, [doneCollab, confirmCollab]);
  const onArchive = vi.fn();
  const onBatchArchive = vi.fn();

  const renderRow = (canArchive: boolean, list = conversations) => (
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="Test"
        latestAt={ts}
        dispatches={[doneCollab, confirmCollab]}
        conversations={list}
        directory={[bot]}
        projects={new Map()}
        selectedId={undefined}
        unreadConversationIds={new Set([unreadSide.id])}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
        canArchive={canArchive}
        onArchiveConversation={onArchive}
        onBatchArchiveConversations={onBatchArchive}
      />
    </ul>
  );

  // Read-only mode exposes no archive buttons or batch archive actions.
  await using screen = await render(renderRow(false));
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  expect(screen.container.querySelector('button[aria-label^="归档 "]')).toBeNull();
  expect(screen.container.textContent).not.toContain("归档旧会话");

  // Writable mode: hover reveals single-row archive button for idle direct & collab rows only.
  await screen.rerender(renderRow(true));
  const idleBtn = screen.getByRole("button", { name: /^已读支线/ });
  await userEvent.hover(idleBtn);
  const idleArchiveBtn = screen.getByRole("button", { name: "归档 已读支线" });
  await expect.element(idleArchiveBtn).toBeVisible();
  await userEvent.click(idleArchiveBtn);
  expect(onArchive).toHaveBeenCalledTimes(1);
  expect(onArchive.mock.calls[0]?.[0]?.id).toBe("idle_side");

  // Busy & empty rows hide hover archive buttons.
  expect(screen.container.querySelector('button[aria-label="归档 运行中支线"]')).toBeNull();
  expect(screen.container.querySelector('button[aria-label="归档 待确认协作"]')).toBeNull();
  expect(screen.container.querySelector('button[aria-label="归档 空白支线"]')).toBeNull();

  // Right-click menu: archivable collab offers enabled 归档; busy collab shows disabled reason.
  const collabBtn = screen.getByRole("button", { name: /^已完协作/ });
  await userEvent.click(collabBtn, { button: "right" });
  const archiveMenuItem = page.getByRole("menuitem", { name: "归档" });
  await expect.element(archiveMenuItem).toBeVisible();
  await userEvent.click(archiveMenuItem);
  expect(onArchive).toHaveBeenCalledTimes(2);
  expect(onArchive.mock.calls[1]?.[0]?.kind).toBe("collaboration");

  const confirmBtn = screen.getByRole("button", { name: /待确认协作/ });
  await userEvent.click(confirmBtn, { button: "right" });
  const blockedItem = page.getByRole("menuitem", { name: "待确认，暂不可归档" });
  await expect.element(blockedItem).toBeVisible();
  await expect.element(blockedItem).toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Escape}");

  // Batch archive footer button passes only idle seen non-empty non-busy entries (idle_side + doneCollab).
  const batchBtn = screen.getByRole("button", { name: "归档旧会话 (2)" });
  await expect.element(batchBtn).toBeVisible();
  await userEvent.click(batchBtn);
  expect(onBatchArchive).toHaveBeenCalledTimes(1);
  expect(onBatchArchive.mock.calls[0]?.[0]?.map((e: { id: string }) => e.id)).toEqual([
    JSON.stringify(["project", "proj_1", "thread_done"]),
    "idle_side",
  ]);

  // Zero eligible entries hides batch archive button completely.
  await screen.rerender(
    renderRow(true, botConversationList([main, runningSide, emptySide], [confirmCollab])),
  );
  expect(screen.container.textContent).not.toContain("归档旧会话");
});

it("displays collaboration task summary instead of legacy main-chat title 1+1 in sidebar sub-rows", async () => {
  const ts = IsoDateTime.make("2026-12-26T10:00:00.000Z");
  const alamMain = makeSession("sess_alam_main", "1+1", 0);
  const alam = makeBot([alamMain]);
  const ethanId = BotId.make("bot_ethan");
  const ethanMain = makeSession("sess_ethan_main", "主对话", 0);
  const ethan: BotRecord = {
    ...makeBot([ethanMain]),
    id: ethanId,
    name: "Ethan",
    roleTitle: "开发工程师",
  };
  const fromAlamMain: BotDispatchRequest = {
    id: "disp_from_alam",
    source: {
      kind: "bot",
      botId: alam.id,
      sessionId: alamMain.id,
      messageId: "msg_from_alam",
    },
    botId: ethan.id,
    botName: ethan.name,
    mode: "ask",
    sourceName: "Alam",
    sourceTitle: "1+1",
    summary: "@Ethan 补齐 Bot 子对话归档入口",
    request: "@Ethan 补齐 Bot 子对话归档入口",
    status: "running",
    depth: 1,
    callChain: [alam.id, ethan.id],
    createdAt: ts,
    updatedAt: ts,
  };
  const conversations = botConversationList(ethan.sessions!, [fromAlamMain]);

  await using screen = await render(
    <ul>
      <BotSidebarRow
        bot={ethan}
        summary="执行中"
        latestAt={ts}
        dispatches={[fromAlamMain]}
        conversations={conversations}
        directory={[alam, ethan]}
        projects={new Map()}
        selectedId={undefined}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
      />
    </ul>,
  );

  const subRow = screen.getByRole("button", { name: /补齐 Bot 子对话归档入口/ });
  await expect.element(subRow).toBeVisible();
  expect(screen.container.querySelector("ul ul")?.textContent).not.toContain("1+1");
});

it("handles rename, delete, archived restore, new chat copy, and search hits from the sidebar", async () => {
  const ts = IsoDateTime.make("2026-12-26T10:00:00.000Z");
  const userMsg = { id: "u1", role: "user" as const, sender: "Owner", text: "Hi", createdAt: ts };
  const main = makeSession("sess_main", "主对话", 0);
  const side: BotSession = { ...makeSession("sess_side", "需求评审", 5), messages: [userMsg] };
  const archivedSide: BotSession = {
    ...makeSession("sess_arch", "已归档旧方案", 1),
    messages: [userMsg],
    archivedAt: ts,
  };
  const archivedCollab: BotDispatchRequest = {
    id: "disp_arch_1",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_arch_1"),
      messageId: "msg_arch_1" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: "历史协作归档",
    sourceName: "MX Code",
    summary: "旧协作结论",
    status: "completed",
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
    archivedAt: ts,
  };
  const bot = makeBot([main, side, archivedSide]);
  const activeConversations = botConversationList([main, side], []);
  const archivedConversations = botConversationList([archivedSide], [archivedCollab]);
  const onNewThread = vi.fn();
  const onRenameSession = vi.fn();
  const onDeleteSession = vi.fn();
  const onRestoreConversation = vi.fn();

  const renderRow = (props?: {
    conversations?: typeof activeConversations;
    archived?: typeof archivedConversations;
    searchQuery?: string;
  }) => (
    <ul>
      <BotSidebarRow
        bot={bot}
        summary="最近动态"
        latestAt={ts}
        dispatches={[archivedCollab]}
        conversations={props?.conversations ?? activeConversations}
        archivedConversations={props?.archived ?? archivedConversations}
        directory={[bot]}
        projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
        selectedId={undefined}
        searchQuery={props?.searchQuery}
        onOpenConversation={vi.fn()}
        active={false}
        onOpen={vi.fn()}
        onNewThread={onNewThread}
        canArchive
        onArchiveConversation={vi.fn()}
        onRestoreConversation={onRestoreConversation}
        onRenameSession={onRenameSession}
        onDeleteSession={onDeleteSession}
      />
    </ul>
  );

  await using screen = await render(renderRow());

  // Bot more menu uses "新对话" (no legacy "新开支线对话") and exposes "已归档（2）" with restore.
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "更多操作 · Alam" }));
  await expect.element(page.getByRole("menuitem", { name: "新对话" })).toBeVisible();
  expect(document.body.textContent ?? "").not.toContain("新开支线");
  const archivedSub = page.getByRole("menuitem", { name: "已归档（2）" });
  await expect.element(archivedSub).toBeVisible();
  await userEvent.hover(archivedSub);
  await expect.element(page.getByText("已归档旧方案")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "恢复 已归档旧方案" }));
  expect(onRestoreConversation).toHaveBeenCalledTimes(1);
  expect(onRestoreConversation.mock.calls[0]?.[0]?.id).toBe("sess_arch");
  await userEvent.keyboard("{Escape}");

  // Expand list -> right-click sub-conversation supports rename & delete.
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  const sideBtn = screen.getByRole("button", { name: /^需求评审/ });
  await userEvent.click(sideBtn, { button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "重命名" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "删除" })).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "重命名" }));
  const renameInput = screen.getByRole("textbox", { name: "重命名对话" });
  await expect.element(renameInput).toBeVisible();
  await userEvent.clear(renameInput);
  await userEvent.type(renameInput, "新需求评审{Enter}");
  expect(onRenameSession).toHaveBeenCalledWith(side, "新需求评审");

  await userEvent.click(screen.getByRole("button", { name: /^需求评审/ }), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "删除" }));
  expect(onDeleteSession).toHaveBeenCalledWith(side);

  // Even when only main chat remains active, archived items keep the expand arrow visible and restorable inline.
  onRestoreConversation.mockClear();
  await screen.rerender(renderRow({ conversations: botConversationList([main], []) }));
  await expect.element(screen.getByRole("button", { name: "对话列表 · Alam" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "已归档（2）" }));
  await userEvent.click(screen.getByRole("button", { name: "恢复 历史协作归档" }));
  expect(onRestoreConversation).toHaveBeenCalledTimes(1);
  expect(onRestoreConversation.mock.calls[0]?.[0]?.kind).toBe("collaboration");

  // Searching auto-reveals matching archived conversation with restore action even when collapsed.
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  await screen.rerender(renderRow({ searchQuery: "旧方案" }));
  await expect
    .element(screen.getByRole("button", { name: "已归档旧方案", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "恢复 已归档旧方案" })).toBeVisible();
});

it("keeps batch archive label and closing parenthesis unclipped in a narrow sidebar and shows busy feedback", async () => {
  const ts = IsoDateTime.make("2026-12-28T10:00:00.000Z");
  const userMsg = { id: "u1", role: "user" as const, sender: "Owner", text: "Hi", createdAt: ts };
  const main: BotSession = { ...makeSession("sess_main", "主对话", 0), messages: [userMsg] };
  const sides = Array.from({ length: 14 }, (_, index) => ({
    ...makeSession(`sess_old_${index + 1}`, `旧会话 ${index + 1}`, index + 1),
    messages: [userMsg],
  }));
  const bot = makeBot([main, ...sides]);
  const conversations = botConversationList(bot.sessions!, []);

  const renderNarrow = (archiveBusy: boolean) => (
    <div className="w-56 overflow-hidden bg-sidebar" data-testid="narrow-sidebar">
      <ul>
        <BotSidebarRow
          bot={bot}
          summary="最近动态"
          latestAt={ts}
          dispatches={[]}
          conversations={conversations}
          directory={[bot]}
          projects={new Map()}
          selectedId={undefined}
          onOpenConversation={vi.fn()}
          active={false}
          onOpen={vi.fn()}
          canArchive
          archiveBusy={archiveBusy}
          onBatchArchiveConversations={vi.fn()}
        />
      </ul>
    </div>
  );

  await using screen = await render(renderNarrow(false));
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));

  const expandBtn = screen.getByRole("button", { name: "展开其余 9 条" });
  const batchBtn = screen.getByRole("button", { name: "归档旧会话 (14)" });
  await expect.element(expandBtn).toBeVisible();
  await expect.element(batchBtn).toBeVisible();

  const containerRect = screen.getByTestId("narrow-sidebar").element().getBoundingClientRect();
  const expandLabel = expandBtn.element().querySelector("span")!;
  const batchRect = batchBtn.element().getBoundingClientRect();
  expect(batchRect.right).toBeLessThanOrEqual(containerRect.right + 1);
  expect(batchBtn.element().scrollWidth).toBeLessThanOrEqual(batchBtn.element().clientWidth + 1);
  expect(expandLabel.scrollWidth).toBeLessThanOrEqual(expandLabel.clientWidth + 1);

  await screen.rerender(renderNarrow(true));
  const busyBtn = screen.getByRole("button", { name: "归档中…" });
  await expect.element(busyBtn).toBeVisible();
  await expect.element(busyBtn).toBeDisabled();
  await expect.element(busyBtn).toHaveAttribute("aria-busy", "true");
});

it("renders a single mutually-exclusive status icon per sub-row, moves running queues to trailing +count, handles paused/failed/confirm states, and preserves narrow-sidebar layout", async () => {
  const ts = IsoDateTime.make("2026-12-29T09:00:00.000Z");
  const main = makeSession("sess_main", "主对话", 0);
  const directFailed: BotSession = {
    ...makeSession("sess_fail", "直聊报错", 6),
    messages: [
      { id: "m_u", role: "user", sender: "Owner", text: "run", createdAt: ts },
      { id: "m_f", role: "bot", sender: "Alam", text: "boom", status: "failed", createdAt: ts },
    ],
  };
  const directQueuedMulti: BotSession = {
    ...makeSession("sess_q2", "纯排队两项", 5),
    queuedMessages: [
      { id: "q1", sender: "Owner", text: "t1", createdAt: ts },
      { id: "q2", sender: "Owner", text: "t2", createdAt: ts },
    ],
  };
  const directHeld: BotSession = {
    ...makeSession("sess_held", "暂缓排队", 4),
    queuedMessages: [{ id: "qh", sender: "Owner", text: "th", createdAt: ts, held: true }],
  };
  const directRunPlusQueue: BotSession = {
    ...makeSession("sess_run_q", "运行加排队", 3),
    messages: [
      { id: "mr", role: "bot", sender: "Alam", text: "", status: "running", createdAt: ts },
    ],
    queuedMessages: [
      { id: "qr1", sender: "Owner", text: "next", createdAt: ts, queueAheadCount: 1 },
    ],
  };
  const directIdle: BotSession = makeSession("sess_idle", "空闲完成", 2);

  const makeCollab = (
    id: string,
    title: string,
    status: BotDispatchRequest["status"],
    extra?: Partial<BotDispatchRequest>,
  ): BotDispatchRequest => ({
    id,
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make(`thread_${id}`),
      messageId: `msg_${id}` as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: title,
    summary: title,
    status,
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
    ...extra,
  });

  const confirmRunning = makeCollab("c_conf_1", "待确认优先", "running");
  const confirmPending: BotDispatchRequest = {
    ...confirmRunning,
    id: "c_conf_2",
    status: "needs_confirmation",
  };
  const confirmQueued: BotDispatchRequest = {
    ...confirmRunning,
    id: "c_conf_3",
    status: "queued",
  };
  const collabPaused = makeCollab("c_paused", "协作已暂停", "paused");
  const longRunTitle = "一个特别特别长的协作任务标题验证窄侧栏截断不会挤没排队角标和时间";
  const collabRunMain = makeCollab("c_run_1", longRunTitle, "running");
  const collabRunQ1: BotDispatchRequest = {
    ...collabRunMain,
    id: "c_run_2",
    status: "queued",
    queueAheadCount: 1,
  };
  const collabRunQ2: BotDispatchRequest = {
    ...collabRunMain,
    id: "c_run_3",
    status: "queued",
  };

  const renderState = (options: {
    botPaused?: boolean;
    sessions?: readonly BotSession[];
    dispatches?: readonly BotDispatchRequest[];
    unreadIds?: readonly string[];
  }) => {
    const sessions = options.sessions ?? [
      main,
      directFailed,
      directQueuedMulti,
      directHeld,
      directRunPlusQueue,
      directIdle,
    ];
    const dispatches = options.dispatches ?? [
      confirmRunning,
      confirmPending,
      confirmQueued,
      collabPaused,
      collabRunMain,
      collabRunQ1,
      collabRunQ2,
    ];
    const bot: BotRecord = { ...makeBot(sessions), paused: options.botPaused ?? false };
    return (
      <div className="w-56 overflow-hidden bg-sidebar" data-testid="status-narrow-sidebar">
        <ul>
          <BotSidebarRow
            bot={bot}
            summary="摘要"
            latestAt={ts}
            dispatches={dispatches}
            conversations={botConversationList(sessions, dispatches)}
            directory={[bot]}
            projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
            selectedId={undefined}
            unreadConversationIds={
              new Set(
                options.unreadIds ?? [
                  directFailed.id,
                  directRunPlusQueue.id,
                  JSON.stringify(["project", "proj_1", "thread_c_conf_1"]),
                ],
              )
            }
            onOpenConversation={vi.fn()}
            active={false}
            onOpen={vi.fn()}
          />
        </ul>
      </div>
    );
  };

  await using screen = await render(renderState({}));
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));

  // Every sub-row shows at most 1 primary status icon in its leading slot.
  const confirmRow = screen.getByRole("button", { name: /待确认优先/ }).element();
  expect(confirmRow.querySelectorAll("[data-conversation-status]")).toHaveLength(1);
  expect(
    confirmRow.querySelector('[data-conversation-status="needs_confirmation"]'),
  ).not.toBeNull();
  expect(confirmRow.querySelector("[data-conversation-queued-count]")).toBeNull();

  const failedRow = screen.getByRole("button", { name: /直聊报错/ }).element();
  expect(failedRow.querySelectorAll("[data-conversation-status]")).toHaveLength(1);
  expect(failedRow.querySelector('[data-conversation-status="failed"]')).not.toBeNull();
  expect(failedRow.querySelector('[data-conversation-status="failed"]')?.className).toContain(
    "text-destructive",
  );

  // Running + queued + unread: blue gap ring on the left, +1 badge after title, NO leading clock or green dot.
  const runQueueRow = screen.getByRole("button", { name: /运行加排队/ }).element();
  expect(runQueueRow.querySelectorAll("[data-conversation-status]")).toHaveLength(1);
  expect(runQueueRow.querySelector('[data-conversation-status="running"]')).not.toBeNull();
  expect(runQueueRow.querySelector('[data-conversation-status="running"]')?.className).toContain(
    "text-info",
  );
  const rqBadge = runQueueRow.querySelector('[data-conversation-queued-count="1"]');
  expect(rqBadge?.textContent).toBe("+1");
  await userEvent.hover(rqBadge!);
  await vi.waitFor(() => {
    expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toContain("1 ahead");
  });
  await userEvent.unhover(rqBadge!);

  // Queued-only with 2 tasks shows orange ClockIcon + numeric count 2.
  const q2Row = screen.getByRole("button", { name: /纯排队两项/ }).element();
  const q2Icon = q2Row.querySelector('[data-conversation-status="queued"]');
  expect(q2Icon).not.toBeNull();
  expect(q2Icon?.className).toContain("text-warning");
  expect(q2Icon?.textContent).toBe("2");

  // Expand remaining rows so held & idle entries (beyond the top-5 cap) are visible.
  await userEvent.click(screen.getByRole("button", { name: "展开其余 2 条" }));

  // Held queue never shows orange queued icon or +count; shows neutral grey paused icon.
  const heldRow = screen.getByRole("button", { name: /暂缓排队/ }).element();
  expect(heldRow.querySelector('[data-conversation-status="queued"]')).toBeNull();
  expect(heldRow.querySelector('[data-conversation-status="paused"]')).not.toBeNull();

  // Paused collaboration shows neutral grey paused circle.
  const pausedRow = screen.getByRole("button", { name: /协作已暂停/ }).element();
  expect(pausedRow.querySelector('[data-conversation-status="paused"]')?.className).toContain(
    "text-muted-foreground",
  );

  // Idle/completed read row leaves the leading slot empty.
  const idleRow = screen.getByRole("button", { name: /空闲完成/ }).element();
  expect(idleRow.querySelector("[data-conversation-status]")).toBeNull();

  // Narrow sidebar: long collaboration title truncates without clipping +2 badge, 协作 label, or timestamp.
  const containerRect = screen
    .getByTestId("status-narrow-sidebar")
    .element()
    .getBoundingClientRect();
  const collabRunRow = screen
    .getByRole("button", { name: /一个特别特别长的协作任务标题/ })
    .element();
  const plusTwo = collabRunRow.querySelector('[data-conversation-queued-count="2"]')!;
  const collabLabel = Array.from(collabRunRow.querySelectorAll("span")).find(
    (el) => el.textContent === "协作",
  )!;
  const timeEl = collabRunRow.lastElementChild!;
  expect(plusTwo.textContent).toBe("+2");
  expect(plusTwo.getBoundingClientRect().right).toBeLessThanOrEqual(containerRect.right + 1);
  expect(collabLabel.getBoundingClientRect().right).toBeLessThanOrEqual(containerRect.right + 1);
  expect(timeEl.getBoundingClientRect().right).toBeLessThanOrEqual(containerRect.right + 1);
  expect(plusTwo.getBoundingClientRect().right).toBeLessThanOrEqual(
    collabLabel.getBoundingClientRect().left + 1,
  );
  expect(collabLabel.getBoundingClientRect().right).toBeLessThanOrEqual(
    timeEl.getBoundingClientRect().left + 1,
  );

  // Pausing the Bot hides both the orange queued icon and trailing +count badges, showing paused instead.
  await screen.rerender(renderState({ botPaused: true }));
  expect(screen.container.querySelector('[data-conversation-status="queued"]')).toBeNull();
  expect(screen.container.querySelector("[data-conversation-queued-count]")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: /纯排队两项/ })
      .element()
      .querySelector('[data-conversation-status="paused"]'),
  ).not.toBeNull();

  // Retrying a failed direct chat clears failed -> running -> completed cleanly.
  const retriedRunning: BotSession = {
    ...directFailed,
    messages: [
      ...directFailed.messages,
      { id: "m_u2", role: "user", sender: "Owner", text: "retry", createdAt: ts },
      { id: "m_r2", role: "bot", sender: "Alam", text: "", status: "running", createdAt: ts },
    ],
  };
  await screen.rerender(
    renderState({
      sessions: [main, retriedRunning],
      dispatches: [],
      unreadIds: [],
    }),
  );
  const retryRow = screen.getByRole("button", { name: /直聊报错/ }).element();
  expect(retryRow.querySelector('[data-conversation-status="failed"]')).toBeNull();
  expect(retryRow.querySelector('[data-conversation-status="running"]')).not.toBeNull();

  const retriedDone: BotSession = {
    ...retriedRunning,
    messages: retriedRunning.messages.map((msg) =>
      msg.id === "m_r2" ? { ...msg, status: "completed", text: "ok" } : msg,
    ),
  };
  await screen.rerender(
    renderState({
      sessions: [main, retriedDone],
      dispatches: [],
      unreadIds: [],
    }),
  );
  expect(
    screen
      .getByRole("button", { name: /直聊报错/ })
      .element()
      .querySelector("[data-conversation-status]"),
  ).toBeNull();
});

it("spins the running status icon only while visible and clears animation across every non-running state", async () => {
  const ts = IsoDateTime.make("2026-12-29T09:30:00.000Z");
  const main = makeSession("sess_main", "主对话", 0);
  const makeCollab = (
    status: BotDispatchRequest["status"],
    extra?: Partial<BotDispatchRequest>,
  ): BotDispatchRequest => ({
    id: "disp_spin_check",
    source: {
      kind: "project",
      projectId: ProjectId.make("proj_1"),
      threadId: ThreadId.make("thread_spin_check"),
      messageId: "msg_spin_check" as never,
    },
    botId: BOT_ID,
    botName: "Alam",
    mode: "ask",
    sourceTitle: "动画状态回归",
    summary: "动画状态回归",
    status,
    depth: 1,
    callChain: [BOT_ID],
    createdAt: ts,
    updatedAt: ts,
    ...extra,
  });

  const renderCollab = (
    status: BotDispatchRequest["status"],
    options?: {
      readonly unread?: boolean;
      readonly selectedId?: string;
      readonly extraSummary?: string;
    },
  ) => {
    const dispatches = [makeCollab(status)];
    const bot = makeBot([main]);
    const unreadId = JSON.stringify(["project", "proj_1", "thread_spin_check"]);
    return (
      <ul>
        <BotSidebarRow
          bot={bot}
          summary={options?.extraSummary ?? "摘要"}
          latestAt={ts}
          dispatches={dispatches}
          conversations={botConversationList([main], dispatches)}
          directory={[bot]}
          projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
          selectedId={options?.selectedId}
          unreadConversationIds={new Set(options?.unread ? [unreadId] : [])}
          onOpenConversation={vi.fn()}
          active={false}
          onOpen={vi.fn()}
        />
      </ul>
    );
  };

  const assertNoResidualSpin = (row: Element) => {
    expect(row.querySelector('[data-conversation-status="running"]')).toBeNull();
    expect(row.querySelector('[role="img"] [role="status"]')).toBeNull();
    for (const node of row.querySelectorAll("span, svg, path, g")) {
      expect(node.classList.contains("motion-safe:visible-animate-spin")).toBe(false);
      expect(node.classList.contains("motion-safe:visible-animate-spin-compositor")).toBe(false);
      if (node instanceof HTMLElement || node instanceof SVGElement) {
        expect(node.style.getPropertyValue("--visible-animation-state")).not.toBe("running");
        expect(node.style.getPropertyValue("--visible-animation-will-change")).not.toBe(
          "transform",
        );
      }
      const computed = getComputedStyle(node);
      expect(computed.animationName).not.toBe("visible-spin");
      expect(computed.animationName).not.toBe("visible-spin-transform");
    }
  };

  const assertRunningSpin = async (row: Element) => {
    const icon = row.querySelector('[data-conversation-status="running"]');
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("role")).toBe("img");
    expect(icon?.getAttribute("aria-label")).toBe("正在执行");
    expect(icon?.className).toContain("text-info");
    expect(icon?.querySelector('[role="status"]')).toBeNull();
    // Keep the tooltip anchor span stationary; rotate an inner HTML span so Chromium stays off the main thread.
    expect(getComputedStyle(icon!).animationName).toBe("none");
    const spinLayer = icon?.querySelector(":scope > span");
    expect(spinLayer).toBeInstanceOf(HTMLSpanElement);
    expect(spinLayer?.getAttribute("aria-hidden")).toBe("true");
    expect(spinLayer?.classList.contains("motion-safe:visible-animate-spin-compositor")).toBe(true);
    expect(spinLayer?.classList.contains("motion-safe:visible-animate-spin")).toBe(false);
    await vi.waitFor(() => {
      expect((spinLayer as HTMLElement).style.getPropertyValue("--visible-animation-state")).toBe(
        "running",
      );
      expect(
        (spinLayer as HTMLElement).style.getPropertyValue("--visible-animation-will-change"),
      ).toBe("transform");
    });
    const spinStyle = getComputedStyle(spinLayer!);
    expect(spinStyle.animationName).toBe("visible-spin-transform");
    expect(spinStyle.animationPlayState).toBe("running");
    expect(spinStyle.willChange).toBe("transform");
    expect(spinStyle.transformOrigin).toBe(
      `${parseFloat(spinStyle.width) / 2}px ${parseFloat(spinStyle.height) / 2}px`,
    );
    const svg = spinLayer?.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("stroke-width")).toBe("1.9");
    expect(svg?.classList.contains("size-3.5")).toBe(true);
    expect(svg?.classList.contains("motion-safe:visible-animate-spin-compositor")).toBe(false);
    expect(svg?.classList.contains("motion-safe:visible-animate-spin")).toBe(false);
    expect(svg?.style.getPropertyValue("--visible-animation-state")).toBe("");
    expect(svg?.style.getPropertyValue("--visible-animation-will-change")).toBe("");
    expect(getComputedStyle(svg!).animationName).toBe("none");
    const path = svg?.querySelector("path");
    expect(path).not.toBeNull();
    expect(getComputedStyle(path!).animationName).toBe("none");
    return icon!;
  };

  await using screen = await render(renderCollab("running"));
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  const row = screen.getByRole("button", { name: /动画状态回归/ }).element();
  const runningIcon = await assertRunningSpin(row);
  const spinLayer = runningIcon.querySelector(":scope > span") as HTMLElement;
  const initialAnim = spinLayer.getAnimations()[0];
  expect(initialAnim).toBeDefined();
  const initialStartTime = initialAnim?.startTime;

  // Repeated parent re-renders (e.g. 10Hz botsLive streaming updates) must keep the same DOM node and animation timeline.
  for (let tick = 1; tick <= 5; tick += 1) {
    await screen.rerender(renderCollab("running", { extraSummary: `流式刷新 #${tick}` }));
  }
  const afterRerenderLayer = screen
    .getByRole("button", { name: /动画状态回归/ })
    .element()
    .querySelector('[data-conversation-status="running"] > span') as HTMLElement;
  expect(afterRerenderLayer).toBe(spinLayer);
  expect(afterRerenderLayer.getAnimations()[0]?.startTime).toBe(initialStartTime);

  await userEvent.hover(runningIcon);
  await vi.waitFor(() => {
    expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toContain(
      "正在执行",
    );
  });
  await userEvent.unhover(runningIcon);

  const nonRunningStates: ReadonlyArray<{
    readonly status: BotDispatchRequest["status"];
    readonly expectedKind: string | null;
    readonly unread?: boolean;
  }> = [
    { status: "queued", expectedKind: "queued" },
    { status: "paused", expectedKind: "paused" },
    { status: "failed", expectedKind: "failed" },
    { status: "needs_confirmation", expectedKind: "needs_confirmation" },
    { status: "completed", expectedKind: "unread", unread: true },
  ];

  for (const state of nonRunningStates) {
    await screen.rerender(renderCollab(state.status, { unread: state.unread ?? false }));
    const currentRow = screen.getByRole("button", { name: /动画状态回归/ }).element();
    assertNoResidualSpin(currentRow);
    expect(
      currentRow.querySelector(`[data-conversation-status="${state.expectedKind}"]`),
    ).not.toBeNull();
  }

  // Re-entering running spins cleanly again; settling to idle clears the icon and animation completely.
  await screen.rerender(renderCollab("running"));
  await assertRunningSpin(screen.getByRole("button", { name: /动画状态回归/ }).element());

  const collabId = JSON.stringify(["project", "proj_1", "thread_spin_check"]);
  await screen.rerender(renderCollab("completed", { unread: false, selectedId: collabId }));
  const selectedIdleRow = screen.getByRole("button", { name: /动画状态回归/ }).element();
  expect(selectedIdleRow.querySelector("[data-conversation-status]")).toBeNull();
  assertNoResidualSpin(selectedIdleRow);

  await screen.rerender(renderCollab("completed", { unread: false }));
  const idleRow = screen.getByRole("button", { name: /动画状态回归/ }).element();
  expect(idleRow.querySelector("[data-conversation-status]")).toBeNull();
  assertNoResidualSpin(idleRow);
});

it("pauses the running status spin layer when scrolled out of view or backgrounded, and resumes when visible again", async () => {
  const ts = IsoDateTime.make("2026-12-29T09:30:00.000Z");
  const main = makeSession("sess_main", "主对话", 0);
  const dispatches: BotDispatchRequest[] = [
    {
      id: "disp_spin_vis",
      source: {
        kind: "project",
        projectId: ProjectId.make("proj_1"),
        threadId: ThreadId.make("thread_spin_vis"),
        messageId: "msg_spin_vis" as never,
      },
      botId: BOT_ID,
      botName: "Alam",
      mode: "ask",
      sourceTitle: "可见性暂停回归",
      summary: "可见性暂停回归",
      status: "running",
      depth: 1,
      callChain: [BOT_ID],
      createdAt: ts,
      updatedAt: ts,
    },
  ];
  const bot = makeBot([main]);

  await using screen = await render(
    <div data-testid="spin-scroll-viewport" className="h-32 overflow-auto">
      <ul>
        <BotSidebarRow
          bot={bot}
          summary="摘要"
          latestAt={ts}
          dispatches={dispatches}
          conversations={botConversationList([main], dispatches)}
          directory={[bot]}
          projects={new Map([[ProjectId.make("proj_1"), "MX Code"]])}
          selectedId={undefined}
          onOpenConversation={vi.fn()}
          active={false}
          onOpen={vi.fn()}
        />
      </ul>
      <div className="h-96" />
    </div>,
  );

  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "对话列表 · Alam" }));
  const row = screen.getByRole("button", { name: /可见性暂停回归/ }).element();
  const spinLayer = row.querySelector('[data-conversation-status="running"] > span') as HTMLElement;
  expect(spinLayer).toBeInstanceOf(HTMLSpanElement);

  await vi.waitFor(() => {
    expect(spinLayer.style.getPropertyValue("--visible-animation-state")).toBe("running");
    expect(spinLayer.style.getPropertyValue("--visible-animation-will-change")).toBe("transform");
  });

  // Scroll the running row completely above the scroll viewport.
  const scrollBox = screen.container.querySelector(
    '[data-testid="spin-scroll-viewport"]',
  ) as HTMLElement;
  scrollBox.scrollTop = 300;
  await vi.waitFor(() => {
    expect(spinLayer.style.getPropertyValue("--visible-animation-state")).toBe("paused");
    expect(spinLayer.style.getPropertyValue("--visible-animation-will-change")).toBe("auto");
    expect(getComputedStyle(spinLayer).animationPlayState).toBe("paused");
  });

  scrollBox.scrollTop = 0;
  await vi.waitFor(() => {
    expect(spinLayer.style.getPropertyValue("--visible-animation-state")).toBe("running");
    expect(spinLayer.style.getPropertyValue("--visible-animation-will-change")).toBe("transform");
  });

  // Backgrounding the tab must pause the animation and release will-change.
  const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => "hidden",
  });
  try {
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => {
      expect(spinLayer.style.getPropertyValue("--visible-animation-state")).toBe("paused");
      expect(spinLayer.style.getPropertyValue("--visible-animation-will-change")).toBe("auto");
    });
  } finally {
    if (originalVisibility) {
      Object.defineProperty(document, "visibilityState", originalVisibility);
    } else {
      delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }
  await vi.waitFor(() => {
    expect(spinLayer.style.getPropertyValue("--visible-animation-state")).toBe("running");
    expect(spinLayer.style.getPropertyValue("--visible-animation-will-change")).toBe("transform");
  });
});

it("aligns timestamps flush right, places high-contrast unread badge on summary row, keeps total unread count alongside visible sub-unreads, and fits narrow sidebars", async () => {
  const ts = IsoDateTime.make("2026-12-29T09:30:00.000Z");
  const main = makeSession("sess_main", "主对话", 0);
  const sideUnread = makeSession("sess_side_cpu", "为啥我们的CPU、内存占用这么高？！", 1);
  const sideUnreadSecond = makeSession("sess_side_badge", "bot卡片重新执行...", 2);
  const botAlam = makeBot([main, sideUnread, sideUnreadSecond]);
  const botEthan: BotRecord = {
    ...makeBot([makeSession("sess_ethan_main", "主对话", 0)]),
    id: BotId.make("bot_ethan"),
    name: "Ethan",
    roleTitle: "开发工程师",
  };
  const longBot: BotRecord = {
    ...makeBot([makeSession("sess_long_main", "主对话", 0)]),
    id: BotId.make("bot_long"),
    name: "超长名字数字员工测试截断",
    roleTitle: "超长岗位标签测试",
  };

  const renderList = (options: {
    readonly alamUnreadCount: number;
    readonly alamUnreadIds?: ReadonlySet<string>;
    readonly alamSearch?: string;
    readonly longUnreadCount?: number;
    readonly dark?: boolean;
  }) => {
    const alamConvs = botConversationList(botAlam.sessions!, []);
    const ethanConvs = botConversationList(botEthan.sessions!, []);
    const longConvs = botConversationList(longBot.sessions!, []);
    return (
      <div
        className={options.dark ? "dark w-56 bg-sidebar p-1" : "w-56 bg-sidebar p-1"}
        data-testid="unread-sidebar-harness"
      >
        <ul className="space-y-0.5">
          <BotSidebarRow
            bot={botAlam}
            summary="安排上了，已顺手排给 @Ethan：排查未读角标"
            latestAt={ts}
            dispatches={[]}
            conversations={alamConvs}
            directory={[botAlam, botEthan]}
            projects={new Map()}
            selectedId={undefined}
            searchQuery={options.alamSearch}
            unreadCount={options.alamUnreadCount}
            {...(options.alamUnreadIds ? { unreadConversationIds: options.alamUnreadIds } : {})}
            onToggleRead={vi.fn()}
            onOpenConversation={vi.fn()}
            active={false}
            onOpen={vi.fn()}
          />
          <BotSidebarRow
            bot={botEthan}
            summary="正在排查源码"
            latestAt={ts}
            dispatches={[]}
            conversations={ethanConvs}
            directory={[botAlam, botEthan]}
            projects={new Map()}
            selectedId={undefined}
            unreadCount={0}
            onOpenConversation={vi.fn()}
            active={false}
            onOpen={vi.fn()}
          />
          <BotSidebarRow
            bot={longBot}
            summary="非常非常长的一条消息摘要用来验证窄侧栏右侧未读角标不被裁切"
            latestAt={ts}
            dispatches={[]}
            conversations={longConvs}
            directory={[longBot]}
            projects={new Map()}
            selectedId={undefined}
            unreadCount={options.longUnreadCount ?? 0}
            onOpenConversation={vi.fn()}
            active={false}
            onOpen={vi.fn()}
          />
        </ul>
      </div>
    );
  };

  // Case 1: Two visible unread sub-conversations -> parent still shows total badge "2" with emphasized summary, sub-rows keep green dots, menu keeps "标为已读".
  await using screen = await render(
    renderList({
      alamUnreadCount: 2,
      alamUnreadIds: new Set([sideUnread.id, sideUnreadSecond.id]),
      longUnreadCount: 120,
    }),
  );

  const [alamLi, ethanLi, longLi] = Array.from(
    screen.getByTestId("unread-sidebar-harness").element().querySelectorAll(":scope > ul > li"),
  );
  const alamBadge = alamLi!.querySelector('[data-row-unread="true"]')!;
  expect(alamBadge.textContent).toBe("2");
  expect(alamBadge.className).toContain("bg-success-solid");
  expect(alamBadge.className).toContain("text-success-solid-foreground");
  expect(alamBadge.getAttribute("aria-label")).toBe("2 条未读");
  const alamSummaryRow = alamLi!.querySelector(
    ":scope > div > button > span.min-w-0.flex-1 > span:nth-child(2) > span:first-child",
  )!;
  expect(alamSummaryRow.className).toContain("font-medium");
  expect(alamSummaryRow.className).toContain("text-sidebar-foreground");
  expect(alamLi!.querySelectorAll('[data-conversation-status="unread"]')).toHaveLength(2);

  // Long bot with 120 unread renders "99+" in the summary row, keeping timestamp right-aligned with Ethan.
  const longBadge = longLi!.querySelector('[data-row-unread="true"]')!;
  expect(longBadge.textContent).toBe("99+");
  expect(longBadge.className).toContain("bg-success-solid");
  expect(longBadge.className).toContain("text-success-solid-foreground");
  const parseCssColorLuminance = (color: string) => {
    const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!match) return null;
    const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])].map((channel) => {
      const s = channel / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  const resolveRgbLuminance = (cssColor: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = cssColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return parseCssColorLuminance(`rgb(${r}, ${g}, ${b})`);
  };
  const assertBadgeContrastAA = (badge: Element) => {
    const style = getComputedStyle(badge);
    const bgLum = resolveRgbLuminance(style.backgroundColor);
    const fgLum = resolveRgbLuminance(style.color);
    expect(bgLum).not.toBeNull();
    expect(fgLum).not.toBeNull();
    const ratio = (Math.max(bgLum!, fgLum!) + 0.05) / (Math.min(bgLum!, fgLum!) + 0.05);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  };
  assertBadgeContrastAA(alamBadge);
  assertBadgeContrastAA(longBadge);

  const getMainTimeRect = (li: Element) => {
    const mainBtn = li.querySelector(":scope > div > button")!;
    const textCol = mainBtn.querySelector(":scope > span.min-w-0.flex-1")!;
    const row1 = textCol.children[0]!;
    return row1.lastElementChild!.getBoundingClientRect();
  };
  const ethanTimeRect = getMainTimeRect(ethanLi!);
  const longTimeRect = getMainTimeRect(longLi!);
  const alamTimeRect = getMainTimeRect(alamLi!);
  expect(Math.abs(longTimeRect.right - ethanTimeRect.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(alamTimeRect.right - ethanTimeRect.right)).toBeLessThanOrEqual(1);

  const containerRect = screen
    .getByTestId("unread-sidebar-harness")
    .element()
    .getBoundingClientRect();
  const longBadgeRect = longBadge.getBoundingClientRect();
  expect(longBadgeRect.top).toBeGreaterThanOrEqual(longTimeRect.bottom - 1);
  expect(longBadgeRect.right).toBeLessThanOrEqual(containerRect.right + 1);
  expect(Math.abs(longBadgeRect.right - ethanTimeRect.right)).toBeLessThanOrEqual(1);
  const alamBadgeRect = alamBadge.getBoundingClientRect();
  expect(alamBadgeRect.top).toBeGreaterThanOrEqual(alamTimeRect.bottom - 1);
  expect(Math.abs(alamBadgeRect.right - ethanTimeRect.right)).toBeLessThanOrEqual(1);

  // Sub-conversation timestamp aligns flush right with main rows too.
  const subTimeRect = alamLi!
    .querySelector("ul > li button")!
    .lastElementChild!.getBoundingClientRect();
  expect(Math.abs(subTimeRect.right - ethanTimeRect.right)).toBeLessThanOrEqual(1);

  // Context menu on Alam still offers "标为已读" when unread lives on visible sub-conversations.
  await userEvent.hover(alamLi!.querySelector(":scope > div > button")!);
  await userEvent.click(screen.getByRole("button", { name: "更多操作 · Alam" }));
  await expect.element(screen.getByRole("menuitem", { name: "标为已读" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => {
    expect(document.querySelector('[role="menuitem"]')).toBeNull();
  });

  // Case 2: Mixed main (1) + visible sub (2) -> parent shows total 3 while sub-row keeps green dot.
  await screen.rerender(
    renderList({
      alamUnreadCount: 3,
      alamUnreadIds: new Set([main.id, sideUnread.id]),
      longUnreadCount: 12,
    }),
  );
  const alamMixedBadge = alamLi!.querySelector('[data-row-unread="true"]');
  expect(alamMixedBadge?.textContent).toBe("3");
  expect(alamLi!.querySelectorAll('[data-conversation-status="unread"]')).toHaveLength(1);
  expect(longLi!.querySelector('[data-row-unread="true"]')?.textContent).toBe("12");

  // Case 3: Search hides unread sub-conversation -> parent still shows total unread count in dark mode.
  await screen.rerender(
    renderList({
      alamUnreadCount: 1,
      alamUnreadIds: new Set([sideUnread.id]),
      alamSearch: "不存在的关键词",
      longUnreadCount: 1,
      dark: true,
    }),
  );
  const alamRolledUp = alamLi!.querySelector('[data-row-unread="true"]')!;
  expect(alamRolledUp.textContent).toBe("1");
  expect(alamRolledUp.className).toContain("bg-success-solid");
  expect(alamRolledUp.className).toContain("text-success-solid-foreground");
  assertBadgeContrastAA(alamRolledUp);

  // Case 4: Manual unread flag (empty set) stays on main summary row.
  await screen.rerender(
    renderList({
      alamUnreadCount: 1,
      alamUnreadIds: new Set(),
      longUnreadCount: 0,
    }),
  );
  expect(alamLi!.querySelector('[data-row-unread="true"]')?.textContent).toBe("1");
  expect(longLi!.querySelector('[data-row-unread="true"]')).toBeNull();
});

it("shows a quick new-chat button left of expand/more on hover, disables while busy, and fits narrow sidebars without overlap", async () => {
  const ts = IsoDateTime.make("2026-12-30T10:00:00.000Z");
  const main = makeSession("sess_main", "主对话", 0);
  const side = makeSession("sess_side", "支线讨论", 1);
  const botWithSub: BotRecord = {
    ...makeBot([main, side]),
    name: "超长名称开发助手",
    roleTitle: "全栈开发工程师",
  };
  const botMainOnly = makeBot([main]);
  const onOpen = vi.fn();
  const onNewThread = vi.fn();

  const renderRow = (options: {
    readonly bot: BotRecord;
    readonly conversations: ReturnType<typeof botConversationList>;
    readonly onNewThread?: (() => void) | undefined;
    readonly newThreadBusy?: boolean;
  }) => (
    <div className="w-56 overflow-hidden bg-sidebar p-1" data-testid="quick-new-chat-sidebar">
      <ul>
        <BotSidebarRow
          bot={options.bot}
          summary="正在执行来自 Alam 的任务"
          latestAt={ts}
          dispatches={[]}
          conversations={options.conversations}
          directory={[options.bot]}
          projects={new Map()}
          selectedId={undefined}
          onOpenConversation={vi.fn()}
          active={false}
          onOpen={onOpen}
          {...(options.onNewThread ? { onNewThread: options.onNewThread } : {})}
          {...(options.newThreadBusy ? { newThreadBusy: true } : {})}
        />
      </ul>
    </div>
  );

  // With sub-conversations: hover reveals [新对话] [>] [...] left-to-right without clipping or overlapping Row 2.
  await using screen = await render(
    renderRow({
      bot: botWithSub,
      conversations: botConversationList([main, side], []),
      onNewThread,
    }),
  );

  const mainCardBtn = screen.container.querySelector("li > div > button")!;
  await userEvent.hover(mainCardBtn);
  const quickNewBtn = screen.getByRole("button", { name: `新对话 · ${botWithSub.name}` });
  const expandBtn = screen.getByRole("button", { name: `对话列表 · ${botWithSub.name}` });
  const moreBtn = screen.getByRole("button", { name: `更多操作 · ${botWithSub.name}` });
  await expect.element(quickNewBtn).toBeVisible();
  await expect.element(expandBtn).toBeVisible();
  await expect.element(moreBtn).toBeVisible();

  const containerRect = screen
    .getByTestId("quick-new-chat-sidebar")
    .element()
    .getBoundingClientRect();
  const quickRect = quickNewBtn.element().getBoundingClientRect();
  const expandRect = expandBtn.element().getBoundingClientRect();
  const moreRect = moreBtn.element().getBoundingClientRect();
  const subtitleRowRect = mainCardBtn.querySelector("span.mt-0\\.5")?.getBoundingClientRect();
  const nameRowRect = mainCardBtn
    .querySelector("span.min-w-0.flex-1 > span")
    ?.firstElementChild?.getBoundingClientRect();
  expect(quickRect.right).toBeLessThanOrEqual(expandRect.left + 1);
  expect(expandRect.right).toBeLessThanOrEqual(moreRect.left + 1);
  expect(moreRect.right).toBeLessThanOrEqual(containerRect.right + 1);
  expect(quickRect.bottom).toBeLessThanOrEqual((subtitleRowRect?.top ?? 0) + 2);
  expect((nameRowRect?.right ?? Infinity) <= quickRect.left + 2).toBe(true);

  await userEvent.hover(quickNewBtn);
  await vi.waitFor(() => {
    const popup = document.querySelector('[data-slot="tooltip-popup"]:not([data-ending-style])');
    expect(popup?.textContent).toContain("新对话");
  });

  await userEvent.click(quickNewBtn);
  expect(onNewThread).toHaveBeenCalledTimes(1);
  expect(onOpen).not.toHaveBeenCalled();

  // Busy state disables both the quick button and the menu item with aria-busy.
  await screen.rerender(
    renderRow({
      bot: botWithSub,
      conversations: botConversationList([main, side], []),
      onNewThread,
      newThreadBusy: true,
    }),
  );
  await userEvent.hover(mainCardBtn);
  await expect.element(quickNewBtn).toBeDisabled();
  await expect.element(quickNewBtn).toHaveAttribute("aria-busy", "true");
  await userEvent.click(moreBtn);
  const newMenuItem = page.getByRole("menuitem", { name: "新对话" });
  await expect.element(newMenuItem).toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => {
    expect(document.querySelector('[role="menuitem"]')).toBeNull();
  });

  // Main-only bot still exposes quick new-chat left of more while omitting expand chevron.
  await screen.rerender(
    renderRow({
      bot: botMainOnly,
      conversations: botConversationList([main], []),
      onNewThread,
    }),
  );
  await userEvent.hover(screen.container.querySelector("li > div > button")!);
  const mainOnlyQuick = screen.getByRole("button", { name: "新对话 · Alam" });
  const mainOnlyMore = screen.getByRole("button", { name: "更多操作 · Alam" });
  await expect.element(mainOnlyQuick).toBeVisible();
  expect(screen.container.querySelector('button[aria-label="对话列表 · Alam"]')).toBeNull();
  expect(mainOnlyQuick.element().getBoundingClientRect().right).toBeLessThanOrEqual(
    mainOnlyMore.element().getBoundingClientRect().left + 1,
  );

  // Without onNewThread handler, no quick new-chat button is rendered.
  await screen.rerender(
    renderRow({
      bot: botMainOnly,
      conversations: botConversationList([main], []),
    }),
  );
  expect(screen.container.querySelector('button[aria-label="新对话 · Alam"]')).toBeNull();
});
