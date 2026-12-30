import {
  botCollaborationKey,
  BotSessionId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotRecord,
} from "@t3tools/contracts";
import { resolveBotActiveTarget } from "@t3tools/shared/botWorkStatus";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { m } from "../../i18n/messages";
import {
  botConversationArchived,
  botConversationSearch,
  type BotConversation,
} from "./botConversations";

export type BotLastConversationRef =
  | { readonly kind: "direct"; readonly sessionId: string }
  | { readonly kind: "collaboration"; readonly collaborationId: string };

export interface BotSidebarGroup {
  readonly id: string;
  readonly name: string;
  readonly botIds: readonly string[];
}

export interface BotTopSideTabsPref {
  readonly hiddenIds: readonly string[];
  readonly retainedIds?: readonly string[] | undefined;
}

export interface BotSidebarPrefs {
  readonly pinnedIds: readonly string[];
  readonly groups: readonly BotSidebarGroup[];
  readonly legacyGroupsMigrated?: boolean | undefined;
  readonly collapsedGroupIds: readonly string[];
  readonly lastReadAtByBotId: Readonly<Record<string, string>>;
  readonly lastConversationByKey: Readonly<Record<string, BotLastConversationRef>>;
  readonly topSideTabsByKey: Readonly<Record<string, BotTopSideTabsPref>>;
  readonly unreadFlagIds: readonly string[];
  readonly filterMode: "all" | "unread";
  readonly baselineIso: string;
}

const STORAGE_KEY = "mxcode:bot-sidebar-prefs:v1";

const DEFAULT_PREFS: BotSidebarPrefs = {
  pinnedIds: [],
  groups: [],
  collapsedGroupIds: [],
  lastReadAtByBotId: {},
  lastConversationByKey: {},
  topSideTabsByKey: {},
  unreadFlagIds: [],
  filterMode: "all",
  baselineIso: new Date().toISOString(),
};

let cachedRaw: string | null = null;
let cachedSnapshot: BotSidebarPrefs = DEFAULT_PREFS;
const listeners = new Set<() => void>();

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function normalizePrefs(parsed: unknown): BotSidebarPrefs {
  if (!parsed || typeof parsed !== "object") return DEFAULT_PREFS;
  const obj = parsed as Record<string, unknown>;
  const pinnedIds = Array.isArray(obj.pinnedIds)
    ? obj.pinnedIds.filter((v): v is string => typeof v === "string")
    : [];
  const fallbackGroupName = m(msg("未命名分组"));
  const groups: BotSidebarGroup[] = Array.isArray(obj.groups)
    ? obj.groups
        .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === "object"))
        .map((g) => ({
          id: typeof g.id === "string" ? g.id : `grp_${Math.random().toString(36).slice(2, 8)}`,
          name: typeof g.name === "string" && g.name.trim() ? g.name.trim() : fallbackGroupName,
          botIds: Array.isArray(g.botIds)
            ? g.botIds.filter((v): v is string => typeof v === "string")
            : [],
        }))
    : [];
  const collapsedGroupIds = Array.isArray(obj.collapsedGroupIds)
    ? obj.collapsedGroupIds.filter((v): v is string => typeof v === "string")
    : [];
  const lastReadAtByBotId: Record<string, string> = {};
  if (obj.lastReadAtByBotId && typeof obj.lastReadAtByBotId === "object") {
    for (const [key, val] of Object.entries(obj.lastReadAtByBotId)) {
      if (typeof val === "string") lastReadAtByBotId[key] = val;
    }
  }
  const lastConversationByKey: Record<string, BotLastConversationRef> = {};
  if (obj.lastConversationByKey && typeof obj.lastConversationByKey === "object") {
    for (const [key, val] of Object.entries(obj.lastConversationByKey)) {
      if (!val || typeof val !== "object") continue;
      const entry = val as Record<string, unknown>;
      if (entry.kind === "direct" && typeof entry.sessionId === "string" && entry.sessionId) {
        lastConversationByKey[key] = { kind: "direct", sessionId: entry.sessionId };
      } else if (
        entry.kind === "collaboration" &&
        typeof entry.collaborationId === "string" &&
        entry.collaborationId
      ) {
        lastConversationByKey[key] = {
          kind: "collaboration",
          collaborationId: entry.collaborationId,
        };
      }
    }
  }
  const topSideTabsByKey: Record<string, BotTopSideTabsPref> = {};
  if (obj.topSideTabsByKey && typeof obj.topSideTabsByKey === "object") {
    for (const [key, val] of Object.entries(obj.topSideTabsByKey)) {
      if (!val || typeof val !== "object") continue;
      const entry = val as Record<string, unknown>;
      const hiddenIds = Array.isArray(entry.hiddenIds)
        ? entry.hiddenIds.filter((v): v is string => typeof v === "string" && v.length > 0)
        : [];
      const retainedIds = Array.isArray(entry.retainedIds)
        ? entry.retainedIds.filter((v): v is string => typeof v === "string" && v.length > 0)
        : undefined;
      topSideTabsByKey[key] =
        retainedIds !== undefined ? { hiddenIds, retainedIds } : { hiddenIds };
    }
  }
  const unreadFlagIds = Array.isArray(obj.unreadFlagIds)
    ? obj.unreadFlagIds.filter((v): v is string => typeof v === "string")
    : [];
  const filterMode = obj.filterMode === "unread" ? "unread" : "all";
  const legacyGroupsMigrated = obj.legacyGroupsMigrated === true;
  const baselineIso =
    typeof obj.baselineIso === "string" ? obj.baselineIso : DEFAULT_PREFS.baselineIso;

  return {
    pinnedIds,
    groups,
    ...(legacyGroupsMigrated ? { legacyGroupsMigrated: true } : {}),
    collapsedGroupIds,
    lastReadAtByBotId,
    lastConversationByKey,
    topSideTabsByKey,
    unreadFlagIds,
    filterMode,
    baselineIso,
  };
}

function readPrefs(): BotSidebarPrefs {
  const storage = getStorage();
  if (!storage) return cachedSnapshot;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh: BotSidebarPrefs = {
        ...DEFAULT_PREFS,
        baselineIso: new Date().toISOString(),
      };
      const serialized = JSON.stringify(fresh);
      storage.setItem(STORAGE_KEY, serialized);
      cachedRaw = serialized;
      cachedSnapshot = fresh;
      return cachedSnapshot;
    }
    if (raw === cachedRaw) return cachedSnapshot;
    cachedRaw = raw;
    cachedSnapshot = normalizePrefs(JSON.parse(raw));
    return cachedSnapshot;
  } catch {
    return cachedSnapshot;
  }
}

function writePrefs(updater: (prev: BotSidebarPrefs) => BotSidebarPrefs) {
  const prev = readPrefs();
  const next = updater(prev);
  if (next === prev) return;
  cachedSnapshot = next;
  const storage = getStorage();
  if (storage) {
    try {
      const serialized = JSON.stringify(next);
      cachedRaw = serialized;
      storage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cachedRaw = null;
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function useBotSidebarPrefs(): BotSidebarPrefs {
  return useSyncExternalStore(subscribe, readPrefs, () => DEFAULT_PREFS);
}

export function setBotSidebarFilterMode(filterMode: "all" | "unread") {
  writePrefs((prev) => (prev.filterMode === filterMode ? prev : { ...prev, filterMode }));
}

export function toggleBotPinned(botId: string) {
  writePrefs((prev) => {
    const exists = prev.pinnedIds.includes(botId);
    return {
      ...prev,
      pinnedIds: exists ? prev.pinnedIds.filter((id) => id !== botId) : [botId, ...prev.pinnedIds],
    };
  });
}

export function validateBotGroupName(
  name: string,
  groups: readonly BotSidebarGroup[],
  ignoreGroupId?: string,
): "empty" | "duplicate" | null {
  const trimmed = name.trim();
  if (!trimmed) return "empty";
  const folded = trimmed.toLocaleLowerCase();
  const exists = groups.some(
    (group) => group.id !== ignoreGroupId && group.name.trim().toLocaleLowerCase() === folded,
  );
  return exists ? "duplicate" : null;
}

export function markLegacyBotGroupsMigrated() {
  writePrefs((prev) =>
    prev.legacyGroupsMigrated ? prev : { ...prev, legacyGroupsMigrated: true },
  );
}

export function createBotSidebarGroup(name: string, initialBotId?: string): string | null {
  const trimmed = name.trim();
  const prev = readPrefs();
  if (validateBotGroupName(trimmed, prev.groups) !== null) return null;
  const id = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  writePrefs((current) => ({
    ...current,
    groups: [
      ...current.groups.map((group) =>
        initialBotId
          ? { ...group, botIds: group.botIds.filter((idItem) => idItem !== initialBotId) }
          : group,
      ),
      {
        id,
        name: trimmed,
        botIds: initialBotId ? [initialBotId] : [],
      },
    ],
  }));
  return id;
}

export function renameBotSidebarGroup(groupId: string, name: string): boolean {
  const trimmed = name.trim();
  const prev = readPrefs();
  if (validateBotGroupName(trimmed, prev.groups, groupId) !== null) return false;
  if (!prev.groups.some((group) => group.id === groupId)) return false;
  writePrefs((current) => ({
    ...current,
    groups: current.groups.map((group) =>
      group.id === groupId ? { ...group, name: trimmed } : group,
    ),
  }));
  return true;
}

export function moveBotSidebarGroup(groupId: string, direction: "up" | "down") {
  writePrefs((prev) => {
    const index = prev.groups.findIndex((group) => group.id === groupId);
    if (index === -1) return prev;
    const nextIndex = direction === "up" ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= prev.groups.length) return prev;
    const next = [...prev.groups];
    const [moved] = next.splice(index, 1);
    next.splice(nextIndex, 0, moved!);
    return { ...prev, groups: next };
  });
}

export function reorderBotSidebarGroups(groupIds: readonly string[]) {
  writePrefs((prev) => {
    const byId = new Map(prev.groups.map((group) => [group.id, group]));
    const ordered: BotSidebarGroup[] = [];
    const seen = new Set<string>();
    for (const id of groupIds) {
      const group = byId.get(id);
      if (group && !seen.has(id)) {
        seen.add(id);
        ordered.push(group);
      }
    }
    for (const group of prev.groups) {
      if (!seen.has(group.id)) ordered.push(group);
    }
    return { ...prev, groups: ordered };
  });
}

export function deleteBotSidebarGroup(groupId: string) {
  writePrefs((prev) => ({
    ...prev,
    groups: prev.groups.filter((group) => group.id !== groupId),
    collapsedGroupIds: prev.collapsedGroupIds.filter((id) => id !== groupId),
  }));
}

export function toggleBotGroupCollapsed(groupId: string) {
  writePrefs((prev) => {
    const collapsed = prev.collapsedGroupIds.includes(groupId);
    return {
      ...prev,
      collapsedGroupIds: collapsed
        ? prev.collapsedGroupIds.filter((id) => id !== groupId)
        : [...prev.collapsedGroupIds, groupId],
    };
  });
}

export function assignBotToSidebarGroup(botId: string, groupId: string | null) {
  // Pinning is purely a shortcut display; moving a bot into a group must never unpin it.
  writePrefs((prev) => ({
    ...prev,
    groups: prev.groups.map((group) => {
      const filtered = group.botIds.filter((id) => id !== botId);
      if (groupId && group.id === groupId) {
        return { ...group, botIds: [...filtered, botId] };
      }
      return { ...group, botIds: filtered };
    }),
  }));
}

export function batchAssignBotsToSidebarGroup(groupId: string, botIds: readonly string[]) {
  const incoming = new Set(botIds);
  if (incoming.size === 0) return;
  writePrefs((prev) => {
    if (!prev.groups.some((group) => group.id === groupId)) return prev;
    return {
      ...prev,
      groups: prev.groups.map((group) => {
        if (group.id === groupId) {
          const merged = [...group.botIds];
          for (const id of incoming) {
            if (!merged.includes(id)) merged.push(id);
          }
          return { ...group, botIds: merged };
        }
        return { ...group, botIds: group.botIds.filter((id) => !incoming.has(id)) };
      }),
    };
  });
}

export function markBotRead(botId: string, timestamp?: string, conversationId?: string) {
  const key = conversationId ? JSON.stringify([botId, conversationId]) : botId;
  const readAt = timestamp ?? new Date().toISOString();
  writePrefs((prev) => {
    const current = prev.lastReadAtByBotId[key];
    const hasFlag = prev.unreadFlagIds.includes(botId);
    if (!hasFlag && current && current >= readAt) return prev;
    return {
      ...prev,
      unreadFlagIds: prev.unreadFlagIds.filter((id) => id !== botId),
      lastReadAtByBotId: {
        ...prev.lastReadAtByBotId,
        [key]: current && current > readAt ? current : readAt,
      },
    };
  });
}

function botConversationMemoryKey(environmentId: string, botId: string): string {
  return `${environmentId}:${botId}`;
}

function arraysEqual(a: readonly string[] | undefined, b: readonly string[] | undefined) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

export function setBotTopSideTabsClosed(
  environmentId: string,
  botId: string,
  closedIds: readonly string[],
  retainedIds: readonly string[],
) {
  if (closedIds.length === 0) return;
  const key = botConversationMemoryKey(environmentId, botId);
  writePrefs((prev) => {
    const current = prev.topSideTabsByKey[key];
    const nextHidden = Array.from(new Set([...(current?.hiddenIds ?? []), ...closedIds]));
    const hiddenSet = new Set(nextHidden);
    const nextRetained = Array.from(new Set(retainedIds)).filter((id) => !hiddenSet.has(id));
    if (
      current &&
      arraysEqual(current.hiddenIds, nextHidden) &&
      arraysEqual(current.retainedIds, nextRetained)
    ) {
      return prev;
    }
    return {
      ...prev,
      topSideTabsByKey: {
        ...prev.topSideTabsByKey,
        [key]: { hiddenIds: nextHidden, retainedIds: nextRetained },
      },
    };
  });
}

export function reopenBotTopSideTab(environmentId: string, botId: string, sessionId: string) {
  const storage = getStorage();
  if (!storage?.getItem(STORAGE_KEY)) return;
  const key = botConversationMemoryKey(environmentId, botId);
  writePrefs((prev) => {
    const current = prev.topSideTabsByKey[key];
    if (!current) return prev;
    const nextHidden = current.hiddenIds.filter((id) => id !== sessionId);
    const nextRetained =
      current.retainedIds !== undefined
        ? current.retainedIds.includes(sessionId)
          ? current.retainedIds
          : [...current.retainedIds, sessionId]
        : undefined;
    if (
      arraysEqual(current.hiddenIds, nextHidden) &&
      arraysEqual(current.retainedIds, nextRetained)
    ) {
      return prev;
    }
    return {
      ...prev,
      topSideTabsByKey: {
        ...prev.topSideTabsByKey,
        [key]:
          nextRetained !== undefined
            ? { hiddenIds: nextHidden, retainedIds: nextRetained }
            : { hiddenIds: nextHidden },
      },
    };
  });
}

export function setBotLastConversation(
  environmentId: string,
  botId: string,
  ref: BotLastConversationRef,
) {
  const key = botConversationMemoryKey(environmentId, botId);
  writePrefs((prev) => {
    const current = prev.lastConversationByKey[key];
    if (
      current &&
      current.kind === ref.kind &&
      (current.kind === "direct"
        ? ref.kind === "direct" && current.sessionId === ref.sessionId
        : ref.kind === "collaboration" && current.collaborationId === ref.collaborationId)
    ) {
      return prev;
    }
    return {
      ...prev,
      lastConversationByKey: {
        ...prev.lastConversationByKey,
        [key]: ref,
      },
    };
  });
}

function matchActiveConversation(
  conversations: readonly BotConversation[],
  ref: BotLastConversationRef,
): BotConversation | undefined {
  return conversations.find(
    (entry) =>
      !botConversationArchived(entry) &&
      (ref.kind === "direct"
        ? entry.kind === "direct" && entry.id === ref.sessionId
        : entry.kind === "collaboration" && entry.id === ref.collaborationId),
  );
}

export function resolveBotLastConversationSearch(
  environmentId: string,
  botId: string,
  conversations: readonly BotConversation[],
  prefs: BotSidebarPrefs,
): ReturnType<typeof botConversationSearch> {
  const saved = prefs.lastConversationByKey[botConversationMemoryKey(environmentId, botId)];
  if (!saved) return {};
  const matched = matchActiveConversation(conversations, saved);
  return matched ? botConversationSearch(matched) : {};
}

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isAfterCutoff(timestamp: string | undefined, cutoff: string): boolean {
  if (!timestamp) return false;
  const tsMs = Date.parse(timestamp);
  const cutoffMs = Date.parse(cutoff);
  if (Number.isFinite(tsMs) && Number.isFinite(cutoffMs)) {
    return tsMs > cutoffMs;
  }
  return timestamp > cutoff;
}

function isUnreadDirectMessage(message: BotChatMessage, cutoff: string): boolean {
  if (message.role !== "bot" || message.dispatchId !== undefined) return false;
  if (message.status === "running" || message.status === "interrupted") return false;
  return isAfterCutoff(message.completedAt ?? message.createdAt, cutoff);
}

interface BotUnreadEntry {
  readonly timestampMs: number;
  readonly target: BotLastConversationRef;
}

function collectBotUnreadEntries(
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  prefs: BotSidebarPrefs,
): BotUnreadEntry[] {
  const allReadAt = prefs.lastReadAtByBotId[bot.id] ?? prefs.baselineIso;
  const cutoffFor = (id: string) => {
    const readAt = prefs.lastReadAtByBotId[JSON.stringify([bot.id, id])];
    return readAt && isAfterCutoff(readAt, allReadAt) ? readAt : allReadAt;
  };
  const entries: BotUnreadEntry[] = [];
  const sessions = bot.sessions ?? [];

  for (const session of sessions) {
    if (session.archivedAt) continue;
    const cutoff = cutoffFor(session.id);
    for (const msgEntry of session.messages) {
      if (!isUnreadDirectMessage(msgEntry, cutoff)) continue;
      entries.push({
        timestampMs: parseTimestampMs(msgEntry.completedAt ?? msgEntry.createdAt),
        target: { kind: "direct", sessionId: session.id },
      });
    }
  }
  if (sessions.length === 0) {
    const defaultSessionId = BotSessionId.make("sess_default_" + bot.id);
    const cutoff = cutoffFor(defaultSessionId);
    for (const msgEntry of bot.messages) {
      if (!isUnreadDirectMessage(msgEntry, cutoff)) continue;
      entries.push({
        timestampMs: parseTimestampMs(msgEntry.completedAt ?? msgEntry.createdAt),
        target: { kind: "direct", sessionId: defaultSessionId },
      });
    }
  }

  const latestDispatchByCollab = new Map<string, BotDispatchRequest>();
  for (const dispatch of dispatches) {
    latestDispatchByCollab.set(botCollaborationKey(dispatch.source), dispatch);
  }
  for (const dispatch of dispatches) {
    const collaborationId = botCollaborationKey(dispatch.source);
    if (dispatch.archivedAt || latestDispatchByCollab.get(collaborationId)?.archivedAt) continue;
    if (dispatch.status !== "completed" && dispatch.status !== "failed") continue;
    const ts = dispatch.updatedAt ?? dispatch.createdAt;
    if (!isAfterCutoff(ts, cutoffFor(collaborationId))) continue;
    entries.push({
      timestampMs: parseTimestampMs(ts),
      target: { kind: "collaboration", collaborationId },
    });
  }

  entries.sort((a, b) => b.timestampMs - a.timestampMs);
  return entries;
}

export function resolveBotOpenConversationSearch(
  environmentId: string,
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  conversations: readonly BotConversation[],
  prefs: BotSidebarPrefs,
): ReturnType<typeof botConversationSearch> {
  const isAvailable = (target: BotLastConversationRef) =>
    matchActiveConversation(conversations, target) !== undefined;
  const activeTarget = resolveBotActiveTarget({
    bot,
    dispatches,
    isAvailable,
  });
  if (activeTarget) {
    const matched = matchActiveConversation(conversations, activeTarget);
    if (matched) return botConversationSearch(matched);
  }
  const unreadTarget = collectBotUnreadEntries(bot, dispatches, prefs).find((entry) =>
    isAvailable(entry.target),
  )?.target;
  if (unreadTarget) {
    const matched = matchActiveConversation(conversations, unreadTarget);
    if (matched) return botConversationSearch(matched);
  }
  return resolveBotLastConversationSearch(environmentId, bot.id, conversations, prefs);
}

export function toggleBotUnreadFlag(botId: string, unread: boolean) {
  writePrefs((prev) => {
    const exists = prev.unreadFlagIds.includes(botId);
    if (unread && exists) return prev;
    if (!unread && !exists) return prev;
    return {
      ...prev,
      unreadFlagIds: unread
        ? [...prev.unreadFlagIds, botId]
        : prev.unreadFlagIds.filter((id) => id !== botId),
    };
  });
}

export function getBotUnreadCountsByConversationId(
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  prefs: BotSidebarPrefs,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const entry of collectBotUnreadEntries(bot, dispatches, prefs)) {
    const id =
      entry.target.kind === "direct" ? entry.target.sessionId : entry.target.collaborationId;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function getBotUnreadConversationIds(
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  prefs: BotSidebarPrefs,
): ReadonlySet<string> {
  return new Set(getBotUnreadCountsByConversationId(bot, dispatches, prefs).keys());
}

export function getBotUnreadCount(
  bot: BotRecord,
  dispatches: readonly BotDispatchRequest[],
  prefs: BotSidebarPrefs,
): number {
  const count = collectBotUnreadEntries(bot, dispatches, prefs).length;
  if (count === 0 && prefs.unreadFlagIds.includes(bot.id)) {
    return 1;
  }
  return count;
}
