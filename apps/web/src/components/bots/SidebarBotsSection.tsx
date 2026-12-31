import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type { BotDispatchRequest, BotRecord, BotSession, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  FolderPlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { cn } from "~/lib/utils";
import { requestConfirmDialog } from "../../confirmDialog";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useProjects } from "../../state/entities";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInput, useSidebarMobile } from "../ui/sidebar";
import { formatBotAttachmentPreviewText } from "./BotChatAttachments";
import { BotGroupBatchAddDialog } from "./BotGroupBatchAddDialog";
import { useBotGroups, type BotGroupActionResult } from "./botGroups";
import { BotSidebarRow } from "./BotSidebarRow";
import {
  PauseBotConfirmDialog,
  summarizeBotRunningWork,
  type BotRunningWorkSummary,
} from "./PauseBotConfirmDialog";
import {
  botCollaborationLabels,
  botConversationArchived,
  botConversationList,
  botConversationSearch,
  botDirectSessions,
  getBotConversationArchiveBlockReason,
  isBotSessionEmpty,
  matchesBotConversationQuery,
  partitionBotSidebarConversations,
  type BotConversation,
} from "./botConversations";
import { useBotDirectories } from "./botMentions";
import { resolveBotProviderBadge } from "./botSidebarProviderBadge";
import {
  getBotUnreadConversationIds,
  getBotUnreadCount,
  markBotRead,
  reopenBotTopSideTab,
  setBotLastConversation,
  setBotSidebarFilterMode,
  toggleBotGroupCollapsed,
  toggleBotPinned,
  toggleBotUnreadFlag,
  useBotSidebarPrefs,
  validateBotGroupName,
  type BotSidebarGroup,
} from "./botSidebarPrefs";

const BOT_DRAG_MIME = "application/x-mxcode-bot-id";
const GROUP_DRAG_MIME = "application/x-mxcode-bot-group-id";

interface GroupVirtualAnchor {
  getBoundingClientRect: () => DOMRect;
}

function focusBotInput(input: HTMLInputElement | null) {
  input?.focus();
}

interface SidebarBotEntry {
  readonly bot: BotRecord;
  readonly environmentId: EnvironmentId;
  readonly entries: readonly BotDispatchRequest[];
  readonly conversations: readonly BotConversation[];
  readonly archivedConversations: readonly BotConversation[];
  readonly directory: readonly BotRecord[];
  readonly summary: string;
  readonly latestAt: string;
  readonly needsConfirmation: boolean;
  readonly unreadCount: number;
  readonly unreadConversationIds: ReadonlySet<string>;
}

function SidebarBotArchiveRow({
  environmentId,
  bot,
  mainEntry,
  isCurrentRoute,
  selectedId,
  onFallbackToMain,
  ...rowProps
}: Omit<
  Parameters<typeof BotSidebarRow>[0],
  | "canArchive"
  | "archiveBusy"
  | "onArchiveConversation"
  | "onRestoreConversation"
  | "onBatchArchiveConversations"
  | "onRenameSession"
  | "onDeleteSession"
> & {
  readonly environmentId: EnvironmentId;
  readonly mainEntry: Extract<BotConversation, { kind: "direct" }> | undefined;
  readonly isCurrentRoute: boolean;
  readonly onFallbackToMain: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canArchive = useAtomValue(
    serverEnvironment.setBotConversationArchived.permissionAtom(environmentId),
  );
  const canBatchArchive = useAtomValue(
    serverEnvironment.setBotConversationsArchived.permissionAtom(environmentId),
  );
  const setConversationArchived = useAtomCommand(serverEnvironment.setBotConversationArchived);
  const setConversationsArchived = useAtomCommand(serverEnvironment.setBotConversationsArchived);
  const renameSession = useAtomCommand(serverEnvironment.renameBotSession);
  const deleteSession = useAtomCommand(serverEnvironment.deleteBotSession);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const setArchiveState = (entry: BotConversation, archived: boolean) =>
    setConversationArchived({
      environmentId,
      input: {
        botId: bot.id,
        conversation:
          entry.kind === "direct"
            ? { kind: "direct", sessionId: entry.id }
            : { kind: "collaboration", dispatchId: entry.latest.id },
        archived,
      },
    });

  const handleSetConversationArchived = async (entry: BotConversation, archived: boolean) => {
    if (!canArchive || archiveBusy) return;
    if (archived && getBotConversationArchiveBlockReason(entry, mainEntry?.id) !== null) return;
    setArchiveBusy(true);
    const result = await setArchiveState(entry, archived);
    setArchiveBusy(false);
    if (result._tag === "Success") {
      if (archived && isCurrentRoute && selectedId === entry.id) {
        onFallbackToMain();
      }
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: archived ? gt("归档失败") : gt("恢复归档失败"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
    }
  };

  const handleRenameSession = async (session: BotSession, nextTitle: string) => {
    if (archiveBusy) return;
    setArchiveBusy(true);
    const result = await renameSession({
      environmentId,
      input: { botId: bot.id, sessionId: session.id, title: nextTitle },
    });
    setArchiveBusy(false);
    if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("重命名失败"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
    }
  };

  const handleDeleteSession = async (session: BotSession) => {
    if (archiveBusy || session.id === mainEntry?.id) return;
    if (!isBotSessionEmpty(session)) {
      const confirmed = await requestConfirmDialog(
        gt("确定要删除对话「{title}」吗？删除后无法恢复。", { title: session.title }),
        { variant: "destructive" },
      );
      if (confirmed === false) return;
    }
    setArchiveBusy(true);
    const result = await deleteSession({
      environmentId,
      input: { botId: bot.id, sessionId: session.id },
    });
    setArchiveBusy(false);
    if (result._tag === "Success") {
      if (isCurrentRoute && selectedId === session.id) {
        onFallbackToMain();
      }
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("删除对话失败"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
    }
  };

  const handleBatchArchiveConversations = async (targets: readonly BotConversation[]) => {
    if (!canBatchArchive || archiveBusy || targets.length === 0) return;
    const eligible = targets.filter(
      (entry) => getBotConversationArchiveBlockReason(entry, mainEntry?.id) === null,
    );
    if (eligible.length === 0) return;
    setArchiveBusy(true);
    const result = await setConversationsArchived({
      environmentId,
      input: {
        botId: bot.id,
        conversations: eligible.map((entry) =>
          entry.kind === "direct"
            ? { kind: "direct" as const, sessionId: entry.id }
            : { kind: "collaboration" as const, dispatchId: entry.latest.id },
        ),
        archived: true,
      },
    });
    setArchiveBusy(false);
    if (result._tag === "Success") {
      const { archivedCount, skippedCount } = result.value;
      const includesSelected =
        isCurrentRoute &&
        selectedId !== undefined &&
        eligible.some((entry) => entry.id === selectedId);
      if (includesSelected && archivedCount > 0) {
        onFallbackToMain();
      }
      if (archivedCount > 0) {
        toastManager.add({
          type: skippedCount > 0 ? "warning" : "success",
          title:
            skippedCount > 0
              ? gt("已归档 {archived} 条旧会话，{failed} 条跳过", {
                  archived: archivedCount,
                  failed: skippedCount,
                })
              : gt("已归档 {count} 条旧会话，可在左侧「已归档」中恢复", {
                  count: archivedCount,
                }),
        });
      } else if (skippedCount > 0) {
        toastManager.add({
          type: "warning",
          title: gt("未归档任何旧会话，{count} 条跳过", {
            count: skippedCount,
          }),
        });
      }
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt("归档旧会话失败，请稍后重试"),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt("操作失败，请稍后重试。"),
      });
    }
  };

  return (
    <BotSidebarRow
      {...rowProps}
      bot={bot}
      selectedId={selectedId}
      canArchive={canArchive}
      archiveBusy={archiveBusy}
      onArchiveConversation={(entry) => void handleSetConversationArchived(entry, true)}
      onRestoreConversation={(entry) => void handleSetConversationArchived(entry, false)}
      {...(canBatchArchive
        ? {
            onBatchArchiveConversations: (entries: readonly BotConversation[]) =>
              void handleBatchArchiveConversations(entries),
          }
        : {})}
      onRenameSession={(session, nextTitle) => void handleRenameSession(session, nextTitle)}
      onDeleteSession={(session) => void handleDeleteSession(session)}
    />
  );
}

export function useSidebarBotsController({ onEnsureExpanded }: { onEnsureExpanded?: () => void }) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const identities = useEnvironmentIdentities();
  const projects = useProjects();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);
  const createSession = useAtomCommand(serverEnvironment.createBotSession);

  const prefs = useBotSidebarPrefs();
  const defaultSessionTitle = gt("主对话");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("activity");
  const [showPaused, setShowPaused] = useState(true);
  const [creatingGroupForBotId, setCreatingGroupForBotId] = useState<string | null | undefined>(
    undefined,
  );
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupError, setNewGroupError] = useState<string | null>(null);
  const [newGroupBusy, setNewGroupBusy] = useState(false);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameGroupDraft, setRenameGroupDraft] = useState("");
  const [renameGroupError, setRenameGroupError] = useState<string | null>(null);
  const renameCancelledRef = useRef(false);
  const [groupMenuState, setGroupMenuState] = useState<{
    readonly groupId: string;
    readonly anchor: GroupVirtualAnchor | null;
  } | null>(null);
  const [batchAddGroupId, setBatchAddGroupId] = useState<string | null>(null);
  const [batchAddBusy, setBatchAddBusy] = useState(false);
  const [draggedBotId, setDraggedBotId] = useState<string | null>(null);
  const [draggedGroupId, setDraggedGroupId] = useState<string | null>(null);
  const [botDropTargetId, setBotDropTargetId] = useState<string | "unassigned" | null>(null);
  const [groupDropIndicator, setGroupDropIndicator] = useState<{
    readonly groupId: string;
    readonly position: "before" | "after";
  } | null>(null);
  const groupSectionRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [collapsedSpecial, setCollapsedSpecial] = useState<Record<string, boolean>>({});
  const [pendingPause, setPendingPause] = useState<{
    readonly environmentId: EnvironmentId;
    readonly bot: BotRecord;
    readonly summary: BotRunningWorkSummary;
  } | null>(null);
  const [pauseBusy, setPauseBusy] = useState(false);
  const creatingSessionKeysRef = useRef<Set<string>>(new Set());
  const [creatingSessionKeys, setCreatingSessionKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const searchInputRef = useRef<HTMLInputElement>(null);

  const environmentIds = [
    ...new Set([
      ...(primaryEnvironmentId ? [primaryEnvironmentId] : []),
      ...identities.map((identity) => identity.environmentId),
    ]),
  ];
  const creationEnvironmentId =
    environmentIds.find((id) => id === search.environmentId) ?? environmentIds[0];
  const botGroups = useBotGroups(creationEnvironmentId);

  const openCreation = (id: EnvironmentId) => {
    onEnsureExpanded?.();
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/bots/new",
      search: { environmentId: id },
    });
  };

  const foldedQuery = query.trim().toLocaleLowerCase();
  const allEntries: SidebarBotEntry[] = useBotDirectories(environmentIds)
    .flatMap(({ environmentId, bots, dispatches }) => {
      const dispatchesByBot = new Map<string, BotDispatchRequest[]>();
      for (const entry of dispatches ?? []) {
        const entries = dispatchesByBot.get(entry.botId);
        if (entries) entries.push(entry);
        else dispatchesByBot.set(entry.botId, [entry]);
      }
      return bots.map((bot) => {
        const entries = dispatchesByBot.get(bot.id) ?? [];
        const allSessions = botDirectSessions(bot, defaultSessionTitle);
        const sessions = allSessions.filter((session) => !session.archivedAt);
        const allConversations = botConversationList(allSessions, entries);
        const conversations = allConversations.filter((entry) => !botConversationArchived(entry));
        const archivedConversations = allConversations.filter(botConversationArchived);
        const message = sessions
          .flatMap((session) => session.messages)
          .filter(
            (entry) =>
              entry.dispatchId === undefined &&
              entry.status !== "running" &&
              (entry.text.trim().length > 0 || (entry.attachments?.length ?? 0) > 0),
          )
          .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
          .at(-1);
        const rawSummary = message?.text.trim()
          ? message.text
          : (formatBotAttachmentPreviewText(message?.attachments, gt) ??
            bot.soul.trim().split("\n")[0] ??
            "");
        const summary = rawSummary
          .replace(/^[#>]+\s*|[\x60*_~]/g, "")
          .replace(/\s+/g, " ")
          .trim();
        const latestAt = conversations[0]?.updatedAt ?? bot.updatedAt;
        const needsConfirmation = entries.some((entry) => entry.status === "needs_confirmation");
        const unreadCount = getBotUnreadCount(bot, entries, prefs);
        const unreadConversationIds = getBotUnreadConversationIds(bot, entries, prefs);
        return {
          bot,
          environmentId,
          entries,
          conversations,
          archivedConversations,
          directory: bots,
          summary,
          latestAt,
          needsConfirmation,
          unreadCount,
          unreadConversationIds,
        };
      });
    })
    .sort(
      (a, b) =>
        (sort === "activity" ? Date.parse(b.latestAt) - Date.parse(a.latestAt) : 0) ||
        a.bot.name.localeCompare(b.bot.name),
    );

  const hasAnyWaiting = allEntries.some((item) => item.needsConfirmation);
  const unreadOrWaitingTotal = allEntries.reduce(
    (acc, item) => acc + (item.needsConfirmation ? 1 : 0) + item.unreadCount,
    0,
  );

  const collaborationFallback = {
    project: gt("项目"),
    bot: gt("Bot"),
    title: gt("协作会话"),
    taskTitle: gt("协作任务"),
  };
  const baseMatchingEntries = allEntries.filter(
    ({
      bot,
      environmentId,
      directory,
      conversations,
      archivedConversations,
      summary,
      needsConfirmation,
      unreadCount,
    }) => {
      if (prefs.filterMode === "unread" && !needsConfirmation && unreadCount === 0) return false;
      if (!foldedQuery) return true;
      if (
        [bot.name, bot.roleTitle ?? "", summary, bot.soul].some((value) =>
          value.toLocaleLowerCase().includes(foldedQuery),
        )
      ) {
        return true;
      }
      const envProjects = new Map(
        projects
          .filter((project) => project.environmentId === environmentId)
          .map((project) => [project.id, project.title]),
      );
      return [...conversations, ...archivedConversations].some((entry) => {
        if (entry.kind === "direct") {
          return matchesBotConversationQuery(query, [entry.session.title]);
        }
        const labels = botCollaborationLabels(entry, directory, envProjects, collaborationFallback);
        return matchesBotConversationQuery(query, [
          labels.title,
          labels.sourceName,
          entry.latest.summary,
        ]);
      });
    },
  );
  const hiddenPausedCount = showPaused
    ? 0
    : baseMatchingEntries.filter((item) => item.bot.paused).length;
  const filteredEntries = showPaused
    ? baseMatchingEntries
    : baseMatchingEntries.filter((item) => !item.bot.paused);
  const hasActiveFilter = sort !== "activity" || !showPaused;

  const pinnedSet = new Set(prefs.pinnedIds);
  const groupByBotId = botGroups.groupByBotId;

  const waitingItems = filteredEntries.filter((item) => item.needsConfirmation);
  const waitingIds = new Set(waitingItems.map((item) => item.bot.id));

  const pinnedItems = filteredEntries.filter(
    (item) => !waitingIds.has(item.bot.id) && pinnedSet.has(item.bot.id),
  );
  const pinnedActiveIds = new Set(pinnedItems.map((item) => item.bot.id));

  const groupedSections = botGroups.groups
    .map((group) => ({
      group,
      items: filteredEntries.filter(
        (item) =>
          !waitingIds.has(item.bot.id) &&
          !pinnedActiveIds.has(item.bot.id) &&
          !item.bot.paused &&
          groupByBotId.get(item.bot.id)?.id === group.id,
      ),
    }))
    .filter((section) => section.items.length > 0 || (!foldedQuery && prefs.filterMode === "all"));

  const groupedBotIds = new Set(
    groupedSections.flatMap((section) => section.items.map((item) => item.bot.id)),
  );

  const activeRegularItems = filteredEntries.filter(
    (item) =>
      !item.bot.paused &&
      !waitingIds.has(item.bot.id) &&
      !pinnedActiveIds.has(item.bot.id) &&
      !groupedBotIds.has(item.bot.id),
  );

  const pausedItems = filteredEntries.filter(
    (item) => item.bot.paused && !waitingIds.has(item.bot.id) && !pinnedActiveIds.has(item.bot.id),
  );

  const clearDragState = () => {
    setDraggedBotId(null);
    setDraggedGroupId(null);
    setBotDropTargetId(null);
    setGroupDropIndicator(null);
  };

  const reportGroupError = (error: string | undefined) => {
    if (!error) return;
    toastManager.add({
      type: "error",
      title: gt("分组操作失败"),
      description: error,
    });
  };

  const revealGroupAfterCreate = (groupId: string | undefined) => {
    if (query.trim()) setQuery("");
    if (prefs.filterMode !== "all") setBotSidebarFilterMode("all");
    if (groupId && prefs.collapsedGroupIds.includes(groupId)) {
      toggleBotGroupCollapsed(groupId);
    }
    if (groupId) {
      requestAnimationFrame(() => {
        groupSectionRefs.current.get(groupId)?.scrollIntoView({ block: "nearest" });
      });
    }
  };

  const runGroupMutation = async (
    change: Parameters<typeof botGroups.changeGroups>[0],
  ): Promise<BotGroupActionResult> => {
    const res = await botGroups.changeGroups(change);
    if (!res.ok) reportGroupError(res.error);
    return res;
  };

  const handleSubmitNewGroup = async () => {
    const trimmed = newGroupName.trim();
    const issue = validateBotGroupName(trimmed, botGroups.groups);
    if (issue === "empty") {
      setNewGroupError(gt("请输入分组名称"));
      return;
    }
    if (issue === "duplicate") {
      setNewGroupError(gt("已存在同名分组，请换一个名称"));
      return;
    }
    setNewGroupBusy(true);
    setNewGroupError(null);
    const res = await botGroups.changeGroups({
      type: "create",
      name: trimmed,
      ...(creatingGroupForBotId
        ? { initialBotIds: [creatingGroupForBotId as BotRecord["id"]] }
        : {}),
    });
    setNewGroupBusy(false);
    if (!res.ok) {
      if (res.error) setNewGroupError(res.error);
      return;
    }
    setCreatingGroupForBotId(undefined);
    setNewGroupName("");
    setNewGroupError(null);
    revealGroupAfterCreate(res.createdGroupId);
  };

  const handleCommitRenameGroup = async (group: BotSidebarGroup) => {
    const trimmed = renameGroupDraft.trim();
    if (!trimmed) {
      setRenameGroupError(gt("请输入分组名称"));
      return;
    }
    if (trimmed === group.name) {
      setRenamingGroupId(null);
      setRenameGroupError(null);
      return;
    }
    const issue = validateBotGroupName(trimmed, botGroups.groups, group.id);
    if (issue === "duplicate") {
      setRenameGroupError(gt("已存在同名分组，请换一个名称"));
      return;
    }
    const res = await botGroups.changeGroups({
      type: "rename",
      groupId: group.id,
      name: trimmed,
    });
    if (!res.ok) {
      if (res.error) setRenameGroupError(res.error);
      return;
    }
    setRenamingGroupId(null);
    setRenameGroupError(null);
  };

  const handleDisbandGroup = async (group: BotSidebarGroup) => {
    const confirmed = await requestConfirmDialog(
      gt("仅解散分组「{name}」，里面的 Bot 和对话都会保留，将自动移回“其他 Bot”。", {
        name: group.name,
      }),
      { variant: "destructive" },
    );
    if (confirmed === false) return;
    await runGroupMutation({ type: "delete", groupId: group.id });
  };

  const handleDropGroup = async (
    targetGroupId: string,
    position: "before" | "after",
    sourceId: string,
  ) => {
    if (sourceId === targetGroupId) return;
    const ids = botGroups.groups.map((group) => group.id).filter((id) => id !== sourceId);
    const targetIndex = ids.indexOf(targetGroupId);
    if (targetIndex === -1) return;
    const insertAt = position === "before" ? targetIndex : targetIndex + 1;
    ids.splice(insertAt, 0, sourceId);
    await runGroupMutation({ type: "reorder", groupIds: ids });
  };

  const renderBotItem = (item: SidebarBotEntry, showGroupBadge = false) => {
    const {
      bot,
      environmentId,
      entries,
      conversations,
      archivedConversations,
      directory,
      latestAt,
      summary,
      unreadCount,
      unreadConversationIds,
    } = item;
    const isCurrentRoute =
      pathname === `/bots/${bot.id}` &&
      (search.environmentId ?? primaryEnvironmentId) === environmentId;
    const botRowKey = `${environmentId}:${bot.id}`;
    const newThreadBusy = creatingSessionKeys.has(botRowKey);
    const { mainEntry } = partitionBotSidebarConversations(conversations, undefined, false);

    return (
      <SidebarBotArchiveRow
        key={`${environmentId}:${bot.id}`}
        environmentId={environmentId}
        mainEntry={mainEntry}
        isCurrentRoute={isCurrentRoute}
        onFallbackToMain={() => {
          if (mainEntry) {
            setBotLastConversation(environmentId, bot.id, {
              kind: "direct",
              sessionId: mainEntry.id,
            });
          }
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, ...(mainEntry ? botConversationSearch(mainEntry) : {}) },
          });
        }}
        bot={bot}
        summary={summary}
        latestAt={latestAt}
        now={now}
        providerBadge={resolveBotProviderBadge({
          primaryModel: bot.primaryModel,
          environmentId,
          presentations,
        })}
        dispatches={entries}
        conversations={conversations}
        archivedConversations={archivedConversations}
        searchQuery={query}
        directory={directory}
        projects={
          new Map(
            projects
              .filter((project) => project.environmentId === environmentId)
              .map((project) => [project.id, project.title]),
          )
        }
        selectedId={
          isCurrentRoute ? (search.collaborationId ?? search.sessionId ?? mainEntry?.id) : undefined
        }
        onOpenConversation={(entry) => {
          if (!botConversationArchived(entry)) {
            if (entry.kind === "direct") {
              reopenBotTopSideTab(environmentId, bot.id, entry.id);
            }
            setBotLastConversation(
              environmentId,
              bot.id,
              entry.kind === "direct"
                ? { kind: "direct", sessionId: entry.id }
                : { kind: "collaboration", collaborationId: entry.id },
            );
          }
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, ...botConversationSearch(entry) },
          });
        }}
        active={isCurrentRoute}
        pinned={pinnedSet.has(bot.id)}
        unreadCount={unreadCount}
        unreadConversationIds={unreadConversationIds}
        groups={botGroups.groups}
        currentGroupId={groupByBotId.get(bot.id)?.id ?? null}
        groupLabel={showGroupBadge ? groupByBotId.get(bot.id)?.name : undefined}
        draggable={botGroups.canEdit}
        onDragStartBot={(event) => {
          event.stopPropagation();
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(BOT_DRAG_MIME, bot.id);
          setDraggedBotId(bot.id);
          setDraggedGroupId(null);
        }}
        onDragEndBot={clearDragState}
        onOpen={() => {
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, ...(mainEntry ? botConversationSearch(mainEntry) : {}) },
          });
        }}
        onTogglePin={() => toggleBotPinned(bot.id)}
        onAssignGroup={(groupId) => {
          void runGroupMutation({ type: "assign", botId: bot.id, groupId });
        }}
        onCreateGroupWithBot={async (groupName) => {
          const res = await botGroups.changeGroups({
            type: "create",
            name: groupName,
            initialBotIds: [bot.id],
          });
          if (res.ok) {
            revealGroupAfterCreate(res.createdGroupId);
          } else {
            reportGroupError(res.error);
          }
          return res;
        }}
        onStartCreateGroup={() => {
          setCreatingGroupForBotId(bot.id);
          setNewGroupName("");
          setNewGroupError(null);
        }}
        onToggleRead={(markUnread) => {
          if (markUnread) toggleBotUnreadFlag(bot.id, true);
          else markBotRead(bot.id, latestAt);
        }}
        newThreadBusy={newThreadBusy}
        onNewThread={async () => {
          if (creatingSessionKeysRef.current.has(botRowKey)) return;
          creatingSessionKeysRef.current.add(botRowKey);
          setCreatingSessionKeys(new Set(creatingSessionKeysRef.current));
          try {
            const result = await createSession({
              environmentId,
              input: { botId: bot.id },
            });
            if (result._tag === "Success") {
              reopenBotTopSideTab(environmentId, bot.id, result.value.sessionId);
              setBotLastConversation(environmentId, bot.id, {
                kind: "direct",
                sessionId: result.value.sessionId,
              });
              if (isMobile) setOpenMobile(false);
              void navigate({
                to: "/bots/$botId",
                params: { botId: bot.id },
                search: { environmentId, sessionId: result.value.sessionId },
              });
              return;
            }
            if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add({
                type: "error",
                title: gt("新建对话失败"),
                description:
                  error instanceof Error
                    ? (thrownErrorMessage(error, messages) ?? error.message)
                    : gt("操作失败，请稍后重试。"),
              });
            }
          } finally {
            creatingSessionKeysRef.current.delete(botRowKey);
            setCreatingSessionKeys(new Set(creatingSessionKeysRef.current));
          }
        }}
        onOpenInspector={() => {
          if (isMobile) setOpenMobile(false);
          void navigate({
            to: "/bots/$botId",
            params: { botId: bot.id },
            search: { environmentId, inspector: "1" },
          });
        }}
        onTogglePaused={() => {
          if (bot.paused) {
            void setPaused({
              environmentId,
              input: { id: bot.id, paused: false },
            });
            return;
          }
          const summary = summarizeBotRunningWork(bot, entries);
          if (!summary.hasRunningWork) {
            void setPaused({
              environmentId,
              input: { id: bot.id, paused: true },
            });
            return;
          }
          setPendingPause({ environmentId, bot, summary });
        }}
        onDelete={async () => {
          const confirmed = await requestConfirmDialog(
            gt("确定要删除 Bot「{name}」吗？其独立工作区与记忆文件也将一并移除。", {
              name: bot.name,
            }),
            { variant: "destructive" },
          );
          if (confirmed === false) return;
          const res = await deleteBot({ environmentId, input: { id: bot.id } });
          if (res._tag === "Success" && isCurrentRoute) {
            void navigate({ to: "/" });
          }
        }}
      />
    );
  };

  const renderCollapsibleSection = (
    key: string,
    title: string,
    items: readonly SidebarBotEntry[],
    tone: "default" | "warning" | "attention" = "default",
    options?: { readonly showGroupBadge?: boolean; readonly unassignedDropTarget?: boolean },
  ) => {
    const isUnassignedDrop = options?.unassignedDropTarget === true;
    const showAsDropHighlight = isUnassignedDrop && botDropTargetId === "unassigned";
    if (
      items.length === 0 &&
      !showAsDropHighlight &&
      !(isUnassignedDrop && draggedBotId !== null)
    ) {
      return null;
    }
    const collapsed = Boolean(collapsedSpecial[key]);
    const handleUnassignedDragOver = (event: DragEvent<HTMLElement>) => {
      if (!isUnassignedDrop || !event.dataTransfer.types.includes(BOT_DRAG_MIME)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (botDropTargetId !== "unassigned") setBotDropTargetId("unassigned");
    };
    const handleUnassignedDrop = (event: DragEvent<HTMLElement>) => {
      if (!isUnassignedDrop) return;
      const sourceBotId = event.dataTransfer.getData(BOT_DRAG_MIME);
      clearDragState();
      if (!sourceBotId) return;
      event.preventDefault();
      if (groupByBotId.has(sourceBotId)) {
        void runGroupMutation({
          type: "assign",
          botId: sourceBotId as BotRecord["id"],
          groupId: null,
        });
      }
    };
    return (
      <section
        aria-label={title}
        data-bot-drop-target={isUnassignedDrop ? "unassigned" : undefined}
        onDragOver={handleUnassignedDragOver}
        onDragLeave={(event) => {
          if (
            isUnassignedDrop &&
            !event.currentTarget.contains(event.relatedTarget as Node | null)
          ) {
            if (botDropTargetId === "unassigned") setBotDropTargetId(null);
          }
        }}
        onDrop={handleUnassignedDrop}
        className={cn(
          "space-y-0.5 rounded-lg transition-colors",
          showAsDropHighlight && "bg-primary/10 ring-1 ring-inset ring-primary/60",
        )}
      >
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsedSpecial((prev) => ({ ...prev, [key]: !collapsed }))}
          className={cn(
            "flex w-full items-center gap-1 rounded-md px-2 py-1 text-left text-2xs font-semibold transition-colors",
            tone === "attention"
              ? "text-attention"
              : tone === "warning"
                ? "text-warning"
                : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
          )}
        >
          <ChevronDownIcon
            className={cn("size-3 shrink-0 transition-transform", collapsed && "-rotate-90")}
          />
          <span className="truncate">{title}</span>
          <span className="tabular-nums opacity-65">{items.length}</span>
        </button>
        {!collapsed ? (
          items.length > 0 ? (
            <ul className="space-y-0.5">
              {items.map((item) => renderBotItem(item, options?.showGroupBadge === true))}
            </ul>
          ) : isUnassignedDrop && draggedBotId !== null ? (
            <p className="px-3 py-1.5 text-2xs text-sidebar-muted-foreground/80">
              {gt("松开以移出分组")}
            </p>
          ) : null
        ) : null}
      </section>
    );
  };

  const createLabel = gt("New bot");

  const toolbarActions = null;

  const searchField = (
    <div className="space-y-2 pt-1">
      <div className="flex items-center gap-2">
        <div className="flex h-8.5 min-w-0 flex-1 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 transition-colors focus-within:border-input">
          <SearchIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            aria-label={gt("Filter bots")}
            placeholder={gt("搜索 Bot、对话或协作…")}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                setQuery("");
              }
            }}
            className="w-full min-w-0 border-0 bg-transparent text-xs text-sidebar-foreground outline-none placeholder:text-sidebar-muted-foreground/70"
          />
          {query ? (
            <button
              type="button"
              aria-label={gt("Close bot search")}
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
              className="grid size-4.5 shrink-0 place-items-center rounded-full text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            >
              <XIcon className="size-3" />
            </button>
          ) : null}
        </div>

        <button
          type="button"
          aria-label={createLabel}
          disabled={!creationEnvironmentId}
          onClick={() => {
            if (creationEnvironmentId) openCreation(creationEnvironmentId);
          }}
          className="grid size-8.5 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-card text-sidebar-foreground/80 transition-colors enabled:hover:bg-sidebar-control-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring enabled:active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <PlusIcon className="size-4" strokeWidth={2.3} />
        </button>
      </div>

      {/* Prototype underlined All / Unread & Waiting tabs + Filter menu */}
      <div className="flex items-center justify-between border-b border-sidebar-border/70 pb-1.5">
        <div role="tablist" aria-label={gt("Bot 筛选视图")} className="flex items-center gap-3.5">
          <button
            type="button"
            role="tab"
            aria-selected={prefs.filterMode === "all"}
            onClick={() => setBotSidebarFilterMode("all")}
            className={cn(
              "relative inline-flex h-6 cursor-pointer items-center text-xs transition-colors",
              prefs.filterMode === "all"
                ? "font-semibold text-sidebar-foreground"
                : "font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground",
            )}
          >
            <span>{gt("全部")}</span>
            {prefs.filterMode === "all" ? (
              <span
                aria-hidden
                className="absolute inset-x-0 -bottom-1.5 h-0.5 rounded-full bg-sidebar-foreground"
              />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={prefs.filterMode === "unread"}
            onClick={() => setBotSidebarFilterMode("unread")}
            className={cn(
              "relative inline-flex h-6 cursor-pointer items-center gap-1.5 text-xs transition-colors",
              prefs.filterMode === "unread"
                ? "font-semibold text-sidebar-foreground"
                : "font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground",
            )}
          >
            <span>{gt("未读与待处理")}</span>
            {unreadOrWaitingTotal > 0 ? (
              <span
                className={cn(
                  "grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 text-2xs font-semibold tabular-nums",
                  hasAnyWaiting
                    ? "bg-attention-dot/12 text-attention"
                    : "bg-sidebar-control-surface text-sidebar-muted-foreground",
                )}
              >
                {unreadOrWaitingTotal}
              </span>
            ) : null}
            {prefs.filterMode === "unread" ? (
              <span
                aria-hidden
                className="absolute inset-x-0 -bottom-1.5 h-0.5 rounded-full bg-sidebar-foreground"
              />
            ) : null}
          </button>
        </div>

        <Menu>
          <MenuTrigger
            render={
              <SidebarHeaderIconButton
                label={gt("Bot filters")}
                variant="toggle"
                aria-pressed={hasActiveFilter}
              />
            }
          >
            <SlidersHorizontalIcon />
            {hasActiveFilter ? (
              <span
                aria-hidden
                data-filter-dot="active"
                className="absolute top-1 right-1 size-1.5 rounded-full bg-info"
              />
            ) : null}
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>{gt("排序")}</MenuGroupLabel>
              <MenuRadioGroup value={sort} onValueChange={setSort}>
                <MenuRadioItem value="activity">
                  <span className="flex min-w-0 items-center justify-between gap-4">
                    <span className="truncate">{gt("Recent activity")}</span>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
                <MenuRadioItem value="name">
                  <span className="flex min-w-0 items-center justify-between gap-4">
                    <span className="truncate">{gt("Name")}</span>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuGroup>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>{gt("显示")}</MenuGroupLabel>
              <MenuCheckboxItem
                variant="switch"
                checked={showPaused}
                onCheckedChange={setShowPaused}
              >
                {gt("显示已暂停的 Bot")}
              </MenuCheckboxItem>
            </MenuGroup>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>{gt("管理")}</MenuGroupLabel>
              <MenuItem
                disabled={!botGroups.canEdit}
                onClick={() => {
                  setCreatingGroupForBotId(null);
                  setNewGroupName("");
                  setNewGroupError(null);
                }}
              >
                <FolderPlusIcon />
                {gt("新建分组")}
              </MenuItem>
              <MenuItem
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  void navigate({ to: "/settings/bots" });
                }}
              >
                <SettingsIcon />
                {gt("Bot settings")}
              </MenuItem>
            </MenuGroup>
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );

  const inlineCreateGroupBox =
    creatingGroupForBotId !== undefined ? (
      <div className="rounded-lg border border-sidebar-border bg-card p-2">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmitNewGroup();
          }}
          className="space-y-1.5"
        >
          <div className="flex items-center gap-1.5">
            <SidebarInput
              ref={focusBotInput}
              nativeInput
              value={newGroupName}
              disabled={newGroupBusy}
              placeholder={gt("输入分组名称…")}
              aria-label={gt("新分组名称")}
              onChange={(event) => {
                setNewGroupName(event.currentTarget.value);
                if (newGroupError) setNewGroupError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setCreatingGroupForBotId(undefined);
                  setNewGroupName("");
                  setNewGroupError(null);
                }
              }}
            />
            <Button type="submit" size="xs" disabled={newGroupBusy} className="shrink-0">
              {gt("确定")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={newGroupBusy}
              className="shrink-0"
              onClick={() => {
                setCreatingGroupForBotId(undefined);
                setNewGroupName("");
                setNewGroupError(null);
              }}
            >
              {gt("取消")}
            </Button>
          </div>
          {newGroupError ? (
            <p role="alert" className="px-0.5 text-3xs text-destructive">
              {newGroupError}
            </p>
          ) : null}
        </form>
      </div>
    ) : null;

  const list = (
    <div
      className="pt-1 pb-2"
      onKeyDown={(event) => {
        if (event.key === "Escape" && (draggedBotId || draggedGroupId)) {
          clearDragState();
        }
      }}
    >
      {filteredEntries.length === 0 &&
      creatingGroupForBotId === undefined &&
      groupedSections.length === 0 ? (
        hiddenPausedCount > 0 ? (
          <div className="space-y-2.5 px-3 py-7 text-center text-xs text-sidebar-muted-foreground">
            <p>{gt("已隐藏 {count} 个暂停的 Bot", { count: hiddenPausedCount })}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => setShowPaused(true)}>
              {gt("显示全部")}
            </Button>
          </div>
        ) : (
          <div className="px-3 py-7 text-center text-xs text-sidebar-muted-foreground">
            {foldedQuery || !showPaused || prefs.filterMode === "unread"
              ? gt("暂无匹配的 Bot")
              : gt("暂无数字员工 Bot，点击右上角 + 创建")}
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          {renderCollapsibleSection("waiting", gt("等待你处理"), waitingItems, "attention", {
            showGroupBadge: true,
          })}
          {renderCollapsibleSection("pinned", gt("已置顶"), pinnedItems, "default", {
            showGroupBadge: true,
          })}

          {/* Clear in-context group header bar with obvious New Group button */}
          {(botGroups.canEdit && !foldedQuery && prefs.filterMode === "all") ||
          inlineCreateGroupBox ? (
            <div className="space-y-1.5">
              {botGroups.canEdit && !foldedQuery && prefs.filterMode === "all" ? (
                <div className="flex items-center justify-between px-2">
                  <span className="text-2xs font-medium text-sidebar-muted-foreground/80">
                    {gt("分组")}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingGroupForBotId(null);
                      setNewGroupName("");
                      setNewGroupError(null);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-ring"
                  >
                    <FolderPlusIcon className="size-3" />
                    <span>{gt("新建分组")}</span>
                  </button>
                </div>
              ) : null}
              {inlineCreateGroupBox}
            </div>
          ) : null}

          {groupedSections.map(({ group, items }) => {
            const collapsed = prefs.collapsedGroupIds.includes(group.id);
            const groupIndex = botGroups.groups.findIndex((candidate) => candidate.id === group.id);
            const groupUnreadCount = items.reduce((sum, item) => sum + item.unreadCount, 0);
            const isRenaming = renamingGroupId === group.id;
            const isBotDropOver = botDropTargetId === group.id;
            const groupDropPos =
              groupDropIndicator?.groupId === group.id ? groupDropIndicator.position : null;
            return (
              <section
                key={group.id}
                ref={(el) => {
                  if (el) groupSectionRefs.current.set(group.id, el);
                  else groupSectionRefs.current.delete(group.id);
                }}
                aria-label={group.name}
                data-bot-group-id={group.id}
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes(BOT_DRAG_MIME)) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    if (botDropTargetId !== group.id) setBotDropTargetId(group.id);
                    if (groupDropIndicator !== null) setGroupDropIndicator(null);
                  } else if (event.dataTransfer.types.includes(GROUP_DRAG_MIME)) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    const rect = event.currentTarget.getBoundingClientRect();
                    const position =
                      event.clientY < rect.top + rect.height / 2 ? "before" : "after";
                    if (
                      groupDropIndicator?.groupId !== group.id ||
                      groupDropIndicator.position !== position
                    ) {
                      setGroupDropIndicator({ groupId: group.id, position });
                    }
                  }
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    if (botDropTargetId === group.id) setBotDropTargetId(null);
                    if (groupDropIndicator?.groupId === group.id) setGroupDropIndicator(null);
                  }
                }}
                onDrop={(event) => {
                  const sourceBotId = event.dataTransfer.getData(BOT_DRAG_MIME);
                  const sourceGroupId = event.dataTransfer.getData(GROUP_DRAG_MIME);
                  const rect = event.currentTarget.getBoundingClientRect();
                  const dropPos = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
                  clearDragState();
                  if (sourceBotId) {
                    event.preventDefault();
                    if (groupByBotId.get(sourceBotId)?.id !== group.id) {
                      void runGroupMutation({
                        type: "assign",
                        botId: sourceBotId as BotRecord["id"],
                        groupId: group.id,
                      });
                    }
                  } else if (sourceGroupId) {
                    event.preventDefault();
                    void handleDropGroup(group.id, dropPos, sourceGroupId);
                  }
                }}
                className={cn(
                  "space-y-0.5 rounded-lg transition-colors",
                  isBotDropOver && "bg-primary/10 ring-1 ring-inset ring-primary/60",
                  groupDropPos === "before" && "border-t-2 border-primary",
                  groupDropPos === "after" && "border-b-2 border-primary",
                )}
              >
                <div
                  draggable={botGroups.canEdit && !isRenaming}
                  onDragStart={(event) => {
                    event.stopPropagation();
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData(GROUP_DRAG_MIME, group.id);
                    setDraggedGroupId(group.id);
                    setDraggedBotId(null);
                  }}
                  onDragEnd={clearDragState}
                  onContextMenu={(event) => {
                    if (!botGroups.canEdit) return;
                    event.preventDefault();
                    setGroupMenuState({
                      groupId: group.id,
                      anchor: {
                        getBoundingClientRect: () =>
                          DOMRect.fromRect({
                            x: event.clientX,
                            y: event.clientY,
                            width: 0,
                            height: 0,
                          }),
                      },
                    });
                  }}
                  className="group/grp flex items-center justify-between gap-1 rounded-md px-2 py-1 text-2xs font-semibold text-sidebar-muted-foreground"
                >
                  {isRenaming ? (
                    <div className="min-w-0 flex-1 space-y-1">
                      <input
                        ref={focusBotInput}
                        type="text"
                        value={renameGroupDraft}
                        aria-label={gt("重命名分组")}
                        onChange={(event) => {
                          setRenameGroupDraft(event.currentTarget.value);
                          if (renameGroupError) setRenameGroupError(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            renameCancelledRef.current = false;
                            void handleCommitRenameGroup(group);
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            renameCancelledRef.current = true;
                            setRenamingGroupId(null);
                            setRenameGroupError(null);
                          }
                        }}
                        onBlur={() => {
                          if (renameCancelledRef.current) {
                            renameCancelledRef.current = false;
                            return;
                          }
                          void handleCommitRenameGroup(group);
                        }}
                        className="h-6 w-full rounded border border-ring bg-card px-1.5 text-xs font-medium text-foreground outline-none"
                      />
                      {renameGroupError ? (
                        <p role="alert" className="text-3xs font-normal text-destructive">
                          {renameGroupError}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-expanded={!collapsed}
                        onClick={() => toggleBotGroupCollapsed(group.id)}
                        onDoubleClick={() => {
                          if (!botGroups.canEdit) return;
                          renameCancelledRef.current = false;
                          setRenamingGroupId(group.id);
                          setRenameGroupDraft(group.name);
                          setRenameGroupError(null);
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left hover:text-sidebar-foreground"
                      >
                        <ChevronDownIcon
                          className={cn(
                            "size-3 shrink-0 transition-transform",
                            collapsed && "-rotate-90",
                          )}
                        />
                        <span className="truncate">{group.name}</span>
                        <span className="tabular-nums opacity-65">{items.length}</span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        {collapsed && groupUnreadCount > 0 ? (
                          <span
                            role="img"
                            data-group-unread="true"
                            aria-label={gt("{count} 条未读", { count: groupUnreadCount })}
                            className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-success-solid px-1 text-3xs leading-none font-bold text-success-solid-foreground tabular-nums"
                          >
                            {groupUnreadCount > 99 ? "99+" : groupUnreadCount}
                          </span>
                        ) : null}
                        {botGroups.canEdit ? (
                          <Menu
                            open={groupMenuState?.groupId === group.id}
                            onOpenChange={(open) => {
                              if (open) {
                                setGroupMenuState({ groupId: group.id, anchor: null });
                              } else if (groupMenuState?.groupId === group.id) {
                                setGroupMenuState(null);
                              }
                            }}
                          >
                            <MenuTrigger
                              render={
                                <button
                                  type="button"
                                  aria-label={gt("分组操作 · {name}", { name: group.name })}
                                  onClick={() =>
                                    setGroupMenuState({ groupId: group.id, anchor: null })
                                  }
                                  className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-sidebar-muted-foreground opacity-70 transition-opacity hover:bg-card hover:text-sidebar-foreground hover:opacity-100 group-hover/grp:opacity-100 focus-visible:opacity-100 focus-visible:outline-ring"
                                />
                              }
                            >
                              <MoreHorizontalIcon className="size-3.5" />
                            </MenuTrigger>
                            <MenuPopup
                              align="end"
                              anchor={
                                groupMenuState?.groupId === group.id
                                  ? (groupMenuState.anchor ?? undefined)
                                  : undefined
                              }
                            >
                              <MenuItem
                                onClick={() => {
                                  setGroupMenuState(null);
                                  renameCancelledRef.current = false;
                                  setRenamingGroupId(group.id);
                                  setRenameGroupDraft(group.name);
                                  setRenameGroupError(null);
                                }}
                              >
                                <PencilIcon />
                                {gt("重命名")}
                              </MenuItem>
                              <MenuItem
                                onClick={() => {
                                  setGroupMenuState(null);
                                  setBatchAddGroupId(group.id);
                                }}
                              >
                                <UserPlusIcon />
                                {gt("添加 Bot 到此分组")}
                              </MenuItem>
                              <MenuItem
                                disabled={groupIndex <= 0}
                                onClick={() => {
                                  setGroupMenuState(null);
                                  void runGroupMutation({
                                    type: "move",
                                    groupId: group.id,
                                    direction: "up",
                                  });
                                }}
                              >
                                <ArrowUpIcon />
                                {gt("上移")}
                              </MenuItem>
                              <MenuItem
                                disabled={
                                  groupIndex === -1 || groupIndex >= botGroups.groups.length - 1
                                }
                                onClick={() => {
                                  setGroupMenuState(null);
                                  void runGroupMutation({
                                    type: "move",
                                    groupId: group.id,
                                    direction: "down",
                                  });
                                }}
                              >
                                <ArrowDownIcon />
                                {gt("下移")}
                              </MenuItem>
                              <MenuSeparator />
                              <MenuItem
                                variant="destructive"
                                onClick={() => {
                                  setGroupMenuState(null);
                                  void handleDisbandGroup(group);
                                }}
                              >
                                <Trash2Icon />
                                {gt("解散分组")}
                              </MenuItem>
                            </MenuPopup>
                          </Menu>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>
                {!collapsed ? (
                  items.length > 0 ? (
                    <ul className="space-y-0.5">{items.map((item) => renderBotItem(item))}</ul>
                  ) : (
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-2xs text-sidebar-muted-foreground/75">
                      <span>{gt("拖入 Bot 或点击添加")}</span>
                      {botGroups.canEdit ? (
                        <button
                          type="button"
                          onClick={() => setBatchAddGroupId(group.id)}
                          className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-2xs font-medium text-foreground/80 hover:bg-sidebar-row-hover hover:text-foreground"
                        >
                          {gt("添加 Bot")}
                        </button>
                      ) : null}
                    </div>
                  )
                ) : null}
              </section>
            );
          })}

          {renderCollapsibleSection(
            "regular",
            waitingItems.length > 0 || pinnedItems.length > 0 || groupedSections.length > 0
              ? gt("其他 Bot")
              : gt("全部数字员工"),
            activeRegularItems,
            "default",
            { unassignedDropTarget: botGroups.groups.length > 0 && botGroups.canEdit },
          )}
          {renderCollapsibleSection("paused", gt("已暂停"), pausedItems, "default", {
            showGroupBadge: true,
          })}
        </div>
      )}
    </div>
  );

  // Keep footer empty so group creation always happens inline near the group list.
  const footer = null;

  const batchAddGroup = batchAddGroupId
    ? (botGroups.groups.find((group) => group.id === batchAddGroupId) ?? null)
    : null;
  const allBotsForBatch = allEntries.map((entry) => entry.bot);

  return {
    toolbarActions,
    searchField,
    list,
    footer,
    editorDialog: (
      <>
        <PauseBotConfirmDialog
          target={pendingPause ? { bot: pendingPause.bot, summary: pendingPause.summary } : null}
          busy={pauseBusy}
          onClose={() => {
            if (!pauseBusy) setPendingPause(null);
          }}
          onConfirm={async (abortRunning) => {
            if (!pendingPause || pauseBusy) return;
            setPauseBusy(true);
            await setPaused({
              environmentId: pendingPause.environmentId,
              input: {
                id: pendingPause.bot.id,
                paused: true,
                abortRunning,
              },
            }).finally(() => setPauseBusy(false));
            setPendingPause(null);
          }}
        />
        <BotGroupBatchAddDialog
          group={batchAddGroup}
          bots={allBotsForBatch}
          groupByBotId={groupByBotId}
          busy={batchAddBusy}
          onClose={() => {
            if (!batchAddBusy) setBatchAddGroupId(null);
          }}
          onSubmit={async (groupId, botIds) => {
            setBatchAddBusy(true);
            const res = await runGroupMutation({
              type: "batchAssign",
              groupId,
              botIds,
            });
            setBatchAddBusy(false);
            if (res.ok) setBatchAddGroupId(null);
          }}
        />
      </>
    ),
  };
}
