import { useAtomValue } from "@effect/atom-react";
import type { BotDispatchRequest, BotRecord, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { BotIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatar } from "../bots/BotAvatar";
import { useBotGroups } from "../bots/botGroups";
import { PauseBotConfirmDialog, usePauseBotAction } from "../bots/PauseBotConfirmDialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Switch } from "../ui/switch";
import { BotBulkModelsDialog, BotRoleTitleBadge } from "./BotBulkModelsDialog";
import { BotEditorDialog } from "./BotEditorDialog";
import { BotInlineModelControls } from "./BotInlineModelControls";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";

const botsListAtom = environmentAtomList("web-bots-list", (environmentId) =>
  serverEnvironment.botsLive({ environmentId, input: {} }),
);

function BotsSettingsContent({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const queries = useAtomValue(botsListAtom(environmentIdsKey([environmentId])));
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);
  const botGroups = useBotGroups(environmentId);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [botDialog, setBotDialog] = useState<
    { readonly mode: "create" } | { readonly mode: "edit"; readonly botId: BotRecord["id"] } | null
  >(null);

  const firstQuery = queries[0];
  const botSnapshot = firstQuery
    ? AsyncResult.getOrElse(firstQuery, () => ({
        bots: [] as ReadonlyArray<BotRecord>,
        dispatches: [] as ReadonlyArray<BotDispatchRequest>,
      }))
    : {
        bots: [] as ReadonlyArray<BotRecord>,
        dispatches: [] as ReadonlyArray<BotDispatchRequest>,
      };
  const bots = botSnapshot.bots;
  const dispatches = botSnapshot.dispatches ?? [];
  const pauseAction = usePauseBotAction({ environmentId, dispatches, setPaused });

  const handleDeleteBot = async (bot: BotRecord) => {
    const confirmed = await requestConfirmDialog(
      gt("确定要删除 Bot「{name}」吗？其独立工作区与记忆文件也将一并移除。", {
        name: bot.name,
      }),
      { variant: "destructive" },
    );
    if (confirmed === false) return;
    await deleteBot({
      environmentId,
      input: { id: bot.id },
    });
  };

  return (
    <>
      <SettingsSection
        id={searchableSetting("bots-list").id}
        title={gt("Bots Management")}
        icon={<BotIcon className="size-4 text-muted-foreground" />}
        headerAction={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={!bots.length}
              onClick={() => setBulkOpen(true)}
            >
              <T>批量配置模型</T>
            </Button>
            <Button size="xs" onClick={() => setBotDialog({ mode: "create" })}>
              <PlusIcon className="size-3.5" />
              <T>新建 Bot</T>
            </Button>
          </div>
        }
      >
        {bots.length === 0 ? (
          <div className="p-6">
            <Empty size="compact">
              <EmptyMedia variant="icon">
                <BotIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>还没有数字员工 Bot</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>为数据开发、BI 运维或 AI 培训老师创建独立工作区。</T>
                </EmptyDescription>
              </EmptyHeader>
              <Button size="sm" onClick={() => setBotDialog({ mode: "create" })}>
                <PlusIcon className="size-3.5" />
                <T>新建第一个 Bot</T>
              </Button>
            </Empty>
          </div>
        ) : (
          bots.map((bot) => (
            <SettingsRow
              key={bot.id}
              title={
                <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  <BotAvatar {...bot} />
                  <span className="min-w-0 truncate">{bot.name}</span>
                  <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                    <Badge variant={bot.paused ? "secondary" : "success"} size="sm">
                      {bot.paused ? <T>已暂停</T> : <T>运行中</T>}
                    </Badge>
                    <BotRoleTitleBadge roleTitle={bot.roleTitle} />
                    {botGroups.groupByBotId.get(bot.id) ? (
                      <Badge variant="outline" size="sm">
                        {botGroups.groupByBotId.get(bot.id)!.name}
                      </Badge>
                    ) : null}
                  </span>
                </span>
              }
              status={
                <BotInlineModelControls
                  bot={bot}
                  environmentId={environmentId}
                  dispatches={dispatches}
                />
              }
              control={
                <div className="flex flex-wrap items-center gap-1.5">
                  <Switch
                    checked={!bot.paused}
                    onCheckedChange={(checked) =>
                      void pauseAction.requestTogglePaused(bot, !checked)
                    }
                    aria-label={gt("切换 {name} 运行状态", { name: bot.name })}
                  />
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setBotDialog({ mode: "edit", botId: bot.id })}
                  >
                    <PencilIcon className="size-3" />
                    <T>编辑</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={gt("删除 {name}", { name: bot.name })}
                    onClick={() => void handleDeleteBot(bot)}
                  >
                    <Trash2Icon className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
              }
            />
          ))
        )}
      </SettingsSection>

      {bulkOpen && (
        <BotBulkModelsDialog
          key={environmentId}
          environmentId={environmentId}
          bots={bots}
          onClose={() => setBulkOpen(false)}
        />
      )}
      {botDialog
        ? (() => {
            if (botDialog.mode === "create") {
              return (
                <BotEditorDialog environmentId={environmentId} onClose={() => setBotDialog(null)} />
              );
            }
            const editingBot = bots.find((item) => item.id === botDialog.botId);
            return editingBot ? (
              <BotEditorDialog
                environmentId={environmentId}
                initial={editingBot}
                onClose={() => setBotDialog(null)}
              />
            ) : null;
          })()
        : null}
      <PauseBotConfirmDialog
        target={pauseAction.pendingTarget}
        busy={pauseAction.busy}
        onClose={pauseAction.closeDialog}
        onConfirm={pauseAction.confirmPause}
      />
    </>
  );
}

export function BotsSettingsPanel() {
  const { environments } = useSettingsScope();
  const connected = environments.find(
    (env) => env.connection.phase === "connected" && env.serverConfig !== null,
  );

  if (!connected) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>请先连接一个本地或远程运行环境，再管理 Bot。</T>
        </p>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      <BotsSettingsContent environmentId={connected.environmentId} />
    </SettingsPageContainer>
  );
}
