import type { BotMemoryId, BotUpsertInput, BotUpsertMemoryInput } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotDetailsDrawer } from "./BotDetailsDrawer";
import {
  type BotInspectorTarget,
  closeBotInspector,
  useBotInspectorStore,
} from "./botInspectorStore";
import { useBotDirectory } from "./botMentions";
import { PauseBotConfirmDialog, usePauseBotAction } from "./PauseBotConfirmDialog";

export function BotDetailsDrawerHost() {
  const target = useBotInspectorStore((state) => state.target);
  if (!target) return null;
  return <BotDetailsDrawerHostContent target={target} />;
}

function BotDetailsDrawerHostContent({ target }: { readonly target: BotInspectorTarget }) {
  const gt = useGT();
  const navigate = useNavigate();
  const location = useLocation({
    select: (loc) => ({
      pathname: loc.pathname,
      environmentId:
        typeof loc.search === "object" && loc.search !== null && "environmentId" in loc.search
          ? (loc.search as { readonly environmentId?: unknown }).environmentId
          : undefined,
    }),
  });
  const { environmentId } = target;
  const { bots, dispatches = [], loaded } = useBotDirectory(environmentId);
  const bot = bots.find((candidate) => candidate.id === target.botId);

  const canUpdateGrowth = useAtomValue(
    serverEnvironment.upsertBotMemory.permissionAtom(environmentId),
  );
  const upsertBot = useAtomCommand(serverEnvironment.upsertBot);
  const addKnowledge = useAtomCommand(serverEnvironment.addBotKnowledge);
  const deleteKnowledge = useAtomCommand(serverEnvironment.deleteBotKnowledge);
  const undoMemory = useAtomCommand(serverEnvironment.undoBotMemory);
  const saveMemory = useAtomCommand(serverEnvironment.upsertBotMemory);
  const readEvolution = useAtomCommand(serverEnvironment.getBotEvolutionEvent);
  const revertEvolution = useAtomCommand(serverEnvironment.revertBotEvolution);
  const reflect = useAtomCommand(serverEnvironment.triggerBotReflection);
  const clearEvolvedSoul = useAtomCommand(serverEnvironment.clearBotEvolvedSoul);
  const setPaused = useAtomCommand(serverEnvironment.setBotPaused);
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot);

  const pauseAction = usePauseBotAction({
    environmentId,
    dispatches,
    setPaused,
  });

  // oxlint-disable-next-line mxcode/no-unreasoned-state-sync -- closes the global inspector store when the target bot is deleted remotely
  useEffect(() => {
    if (loaded && !bot) {
      closeBotInspector();
    }
  }, [loaded, bot]);

  if (!bot) {
    return (
      <PauseBotConfirmDialog
        target={pauseAction.pendingTarget}
        busy={pauseAction.busy}
        onClose={pauseAction.closeDialog}
        onConfirm={pauseAction.confirmPause}
      />
    );
  }

  const handleUpdateBot = async (input: BotUpsertInput): Promise<boolean> => {
    const result = await upsertBot({ environmentId, input });
    return result._tag === "Success";
  };

  const handleAddKnowledge = async (fileName: string, content: string): Promise<boolean> => {
    const trimmedName = fileName.trim();
    if (!trimmedName) return false;
    const result = await addKnowledge({
      environmentId,
      input: { botId: bot.id, fileName: trimmedName, content },
    });
    return result._tag === "Success";
  };

  const handleDeleteKnowledge = async (fileName: string): Promise<boolean> => {
    const result = await deleteKnowledge({
      environmentId,
      input: { botId: bot.id, fileName },
    });
    return result._tag === "Success";
  };

  const handleUndoMemory = async (memoryId: BotMemoryId) => {
    await undoMemory({
      environmentId,
      input: { botId: bot.id, memoryId },
    });
  };

  const handleSaveMemory = async (input: Omit<BotUpsertMemoryInput, "botId">) => {
    const result = await saveMemory({
      environmentId,
      input: { ...input, botId: bot.id },
    });
    return result._tag === "Success";
  };

  const handleReadEvolution = async (eventId: string) => {
    const result = await readEvolution({
      environmentId,
      input: { botId: bot.id, eventId },
    });
    return result._tag === "Success" ? result.value : null;
  };

  const handleRevertEvolution = async (eventId: string) => {
    const result = await revertEvolution({
      environmentId,
      input: { botId: bot.id, eventId },
    });
    return result._tag === "Success";
  };

  const handleReflect = async () => {
    const result = await reflect({
      environmentId,
      input: { botId: bot.id },
    });
    return result._tag === "Success" ? result.value.changed : null;
  };

  const handleClearEvolvedSoul = async () => {
    const result = await clearEvolvedSoul({
      environmentId,
      input: { botId: bot.id },
    });
    return result._tag === "Success";
  };

  const handleDeleteBot = async () => {
    const confirmed = await requestConfirmDialog(
      gt("确定要删除 Bot「{name}」吗？其独立工作区与记忆文件也将一并移除。", {
        name: bot.name,
      }),
      { variant: "destructive" },
    );
    if (confirmed === false) return;
    const result = await deleteBot({
      environmentId,
      input: { id: bot.id },
    });
    if (result._tag === "Success") {
      closeBotInspector();
      const sameEnv =
        location.environmentId === undefined || location.environmentId === environmentId;
      if (location.pathname === `/bots/${bot.id}` && sameEnv) {
        void navigate({ to: "/" });
      }
    }
  };

  return (
    <>
      <BotDetailsDrawer
        key={`${environmentId}:${bot.id}:${target.requestedGrowthId ?? ""}`}
        open
        docked={false}
        onClose={closeBotInspector}
        bot={bot}
        bots={bots}
        dispatches={dispatches}
        environmentId={environmentId}
        requestedGrowthId={target.requestedGrowthId}
        onAddKnowledge={handleAddKnowledge}
        onDeleteKnowledge={handleDeleteKnowledge}
        onUndoMemory={handleUndoMemory}
        onSaveMemory={canUpdateGrowth ? handleSaveMemory : undefined}
        onReflect={canUpdateGrowth ? handleReflect : undefined}
        onReadEvolution={handleReadEvolution}
        onRevertEvolution={canUpdateGrowth ? handleRevertEvolution : undefined}
        onUpdateBot={handleUpdateBot}
        onTogglePaused={(paused) => pauseAction.requestTogglePaused(bot, paused)}
        onClearEvolvedSoul={handleClearEvolvedSoul}
        onDeleteBot={handleDeleteBot}
      />
      <PauseBotConfirmDialog
        target={pauseAction.pendingTarget}
        busy={pauseAction.busy}
        onClose={pauseAction.closeDialog}
        onConfirm={pauseAction.confirmPause}
      />
    </>
  );
}
