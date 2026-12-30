import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  BotGroup,
  BotGroupsChange,
  BotGroupsSnapshot,
  BotId,
  EnvironmentId,
  ServerConfig,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef } from "react";

import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  assignBotToSidebarGroup,
  batchAssignBotsToSidebarGroup,
  createBotSidebarGroup,
  deleteBotSidebarGroup,
  markLegacyBotGroupsMigrated,
  moveBotSidebarGroup,
  renameBotSidebarGroup,
  reorderBotSidebarGroups,
  useBotSidebarPrefs,
  validateBotGroupName,
  type BotSidebarGroup,
} from "./botSidebarPrefs";

const EMPTY_GROUPS_SNAPSHOT: BotGroupsSnapshot = { initialized: false, groups: [] };

const botGroupsByEnvironment = environmentAtomList("web-bot-groups", (environmentId) =>
  serverEnvironment.botGroupsLive({ environmentId, input: {} }),
);

const readSupportsBotGroups = (config: ServerConfig | null) =>
  config?.environment.capabilities.botGroups === true;

const migrationAttemptedEnvs = new Set<string>();

export interface BotGroupActionResult {
  readonly ok: boolean;
  readonly createdGroupId?: string | undefined;
  readonly error?: string | undefined;
}

export function useBotGroupNameError() {
  const gt = useGT();
  return (name: string, groups: readonly BotSidebarGroup[], ignoreGroupId?: string) => {
    const issue = validateBotGroupName(name, groups, ignoreGroupId);
    if (issue === "empty") return gt("请输入分组名称");
    if (issue === "duplicate") return gt("已存在同名分组，请换一个名称");
    return null;
  };
}

function applyLocalBotGroupChange(
  change: BotGroupsChange,
  formatNameError: (
    name: string,
    groups: readonly BotSidebarGroup[],
    ignoreId?: string,
  ) => string | null,
  currentGroups: readonly BotSidebarGroup[],
  messages: { readonly failed: string; readonly notFound: string },
): BotGroupActionResult {
  switch (change.type) {
    case "create": {
      const error = formatNameError(change.name, currentGroups);
      if (error) return { ok: false, error };
      const id = createBotSidebarGroup(change.name, change.initialBotIds?.[0]);
      if (!id)
        return { ok: false, error: formatNameError(change.name, currentGroups) ?? messages.failed };
      if ((change.initialBotIds?.length ?? 0) > 1) {
        batchAssignBotsToSidebarGroup(id, change.initialBotIds!);
      }
      return { ok: true, createdGroupId: id };
    }
    case "rename": {
      const error = formatNameError(change.name, currentGroups, change.groupId);
      if (error) return { ok: false, error };
      const ok = renameBotSidebarGroup(change.groupId, change.name);
      return ok ? { ok: true } : { ok: false, error: messages.notFound };
    }
    case "delete":
      deleteBotSidebarGroup(change.groupId);
      return { ok: true };
    case "move":
      moveBotSidebarGroup(change.groupId, change.direction);
      return { ok: true };
    case "reorder":
      reorderBotSidebarGroups(change.groupIds);
      return { ok: true };
    case "assign":
      assignBotToSidebarGroup(change.botId, change.groupId);
      return { ok: true };
    case "batchAssign":
      batchAssignBotsToSidebarGroup(change.groupId, change.botIds);
      return { ok: true };
    case "migrateIfEmpty":
      return { ok: true };
  }
}

export function useBotGroups(environmentId: EnvironmentId | null | undefined) {
  const gt = useGT();
  const messages = useMessages();
  const prefs = useBotSidebarPrefs();
  const formatNameError = useBotGroupNameError();
  const supportsServerGroups =
    useAtomValue(
      serverEnvironment.configValueAtom(environmentId ?? null),
      readSupportsBotGroups,
    ) === true;
  const canChangeRemote = useAtomValue(
    serverEnvironment.changeBotGroups.permissionAtom(environmentId ?? ("" as EnvironmentId)),
  );
  const canChange = supportsServerGroups ? canChangeRemote === true : true;
  const resultsRaw = useAtomValue(
    botGroupsByEnvironment(
      environmentIdsKey(environmentId && supportsServerGroups ? [environmentId] : []),
    ),
  );
  const results = Array.isArray(resultsRaw) ? resultsRaw : [];
  const changeRemote = useAtomCommand(serverEnvironment.changeBotGroups);
  const migratingRef = useRef(false);

  const remoteResult = environmentId && supportsServerGroups ? results[0] : undefined;
  const loaded = remoteResult !== undefined && AsyncResult.isSuccess(remoteResult);
  const snapshot: BotGroupsSnapshot = loaded ? remoteResult.value : EMPTY_GROUPS_SNAPSHOT;

  // Gently migrate legacy local groups once when a server has no initialized group state yet.
  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- one-time migration RPC to move legacy localStorage groups into the connected server when uninitialized
  useEffect(() => {
    if (!environmentId || !supportsServerGroups || !loaded || !canChange) return;
    if (snapshot.initialized) {
      if (!prefs.legacyGroupsMigrated && prefs.groups.length > 0) {
        markLegacyBotGroupsMigrated();
      }
      return;
    }
    if (prefs.legacyGroupsMigrated || prefs.groups.length === 0) return;
    if (migratingRef.current || migrationAttemptedEnvs.has(environmentId)) return;
    migratingRef.current = true;
    migrationAttemptedEnvs.add(environmentId);
    const legacyGroups: BotGroup[] = prefs.groups.map((group) => ({
      id: group.id,
      name: group.name,
      botIds: group.botIds.map((id) => id as BotId),
    }));
    void changeRemote({
      environmentId,
      input: { type: "migrateIfEmpty", groups: legacyGroups },
    })
      .then((res) => {
        if (res._tag === "Success") {
          markLegacyBotGroupsMigrated();
        } else {
          migrationAttemptedEnvs.delete(environmentId);
        }
      })
      .finally(() => {
        migratingRef.current = false;
      });
  }, [
    canChange,
    changeRemote,
    environmentId,
    loaded,
    prefs.groups,
    prefs.legacyGroupsMigrated,
    snapshot.initialized,
    supportsServerGroups,
  ]);

  const groups: readonly BotSidebarGroup[] = supportsServerGroups
    ? loaded
      ? snapshot.groups
      : []
    : prefs.groups;

  const changeGroups = async (change: BotGroupsChange): Promise<BotGroupActionResult> => {
    if (change.type === "create") {
      const error = formatNameError(change.name, groups);
      if (error) return { ok: false, error };
    } else if (change.type === "rename") {
      const error = formatNameError(change.name, groups, change.groupId);
      if (error) return { ok: false, error };
    }
    if (!supportsServerGroups || !environmentId) {
      return applyLocalBotGroupChange(change, formatNameError, prefs.groups, {
        failed: gt("创建分组失败"),
        notFound: gt("分组不存在或已被解散"),
      });
    }
    const result = await changeRemote({ environmentId, input: change });
    if (result._tag === "Success") {
      return { ok: true, createdGroupId: result.value.createdGroupId };
    }
    if (isAtomCommandInterrupted(result)) {
      return { ok: false };
    }
    const err = squashAtomCommandFailure(result);
    const errorMessage =
      err instanceof Error
        ? (thrownErrorMessage(err, messages) ?? err.message)
        : gt("操作失败，请稍后重试。");
    return { ok: false, error: errorMessage };
  };

  const groupByBotId = new Map<string, BotSidebarGroup>();
  for (const group of groups) {
    for (const botId of group.botIds) {
      groupByBotId.set(botId, group);
    }
  }

  return {
    groups,
    groupByBotId,
    supportsServerGroups,
    loaded: supportsServerGroups ? loaded : true,
    canEdit: supportsServerGroups ? canChange : true,
    changeGroups,
  };
}
