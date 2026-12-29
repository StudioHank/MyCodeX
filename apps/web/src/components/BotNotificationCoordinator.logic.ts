import {
  botCollaborationKey,
  BotSessionId,
  type BotChatMessage,
  type BotDispatchRequest,
  type BotId,
  type BotListResult,
  type BotRecord,
  type BotSession,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";

import { botDirectSessions } from "./bots/botConversations";

export type BotNotificationStatus = "completed" | "failed" | "input" | "needs_confirmation";

export type BotNotificationEvent =
  | {
      readonly kind: "direct";
      readonly environmentId: EnvironmentId;
      readonly botId: BotId;
      readonly botName: string;
      readonly sessionId: BotSessionId;
      readonly sessionTitle: string;
      readonly messageId: string;
      readonly status: "completed" | "failed" | "input";
      readonly requestId?: string;
      readonly tagKey: string;
      readonly toastKey: string;
      readonly soundKind: "completion" | "input";
    }
  | {
      readonly kind: "collaboration";
      readonly environmentId: EnvironmentId;
      readonly dispatch: BotDispatchRequest;
      readonly collaborationId: string;
      readonly summary: string;
      readonly status: BotNotificationStatus;
      readonly requestId?: string;
      readonly tagKey: string;
      readonly toastKey: string;
      readonly soundKind: "completion" | "input";
    };

export type ActiveNotificationView =
  | {
      readonly kind: "thread";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
    }
  | {
      readonly kind: "bot";
      readonly environmentId: EnvironmentId | undefined;
      readonly botId: BotId;
      readonly sessionId: string | undefined;
      readonly collaborationId: string | undefined;
    }
  | {
      readonly kind: "other";
    };

export type BotNotificationNavigationTarget =
  | {
      readonly to: "/$environmentId/$threadId";
      readonly params: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
    }
  | {
      readonly to: "/bots/$botId";
      readonly params: { readonly botId: BotId };
      readonly search: {
        readonly environmentId: EnvironmentId;
        readonly sessionId?: BotSessionId;
        readonly collaborationId?: string;
      };
    };

const MAX_NOTIFICATION_SUMMARY_CHARS = 80;

/**
 * Matches `botConversations.ts`'s main session resolution: oldest active session wins,
 * breaking equal-millisecond ties in favor of the later array index because `createSession`
 * prepends newer sessions.
 */
export function resolveBotMainSessionId(
  bot: Pick<BotRecord, "id" | "sessions">,
): BotSessionId | undefined {
  if (!bot.sessions?.length) return BotSessionId.make("sess_default_" + bot.id);
  const indexed = bot.sessions.map((session, index) => ({ session, index }));
  const compare = (
    a: { readonly session: BotSession; readonly index: number },
    b: { readonly session: BotSession; readonly index: number },
  ) => Date.parse(a.session.createdAt) - Date.parse(b.session.createdAt) || b.index - a.index;
  const active = indexed.filter(({ session }) => !session.archivedAt).toSorted(compare);
  return (active[0] ?? indexed.toSorted(compare)[0])?.session.id;
}

/**
 * Only dispatches that report directly back to the user notify on completion or failure:
 * user-initiated `@Bot` mentions, and top-level bot delegations with `wakeOnSettle !== true`.
 * Deeper internal re-dispatches and `wakeOnSettle: true` delegations suppress completion/failure
 * so the user hears once from the final reply (while still alerting on blocking user inputs).
 */
export function shouldNotifyDispatchSettlement(dispatch: BotDispatchRequest): boolean {
  if (dispatch.archivedAt) return false;
  if (dispatch.parentId !== undefined || dispatch.depth > 1) return false;
  if (dispatch.origin === "mention") return true;
  return dispatch.wakeOnSettle !== true;
}

export function cleanDispatchNotificationSummary(dispatch: BotDispatchRequest): string {
  const raw =
    dispatch.summary.trim() || dispatch.request?.trim() || dispatch.sourceTitle?.trim() || "";
  if (!raw) return "";
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .replace(/^(?:@[A-Za-z0-9_\u4e00-\u9fa5().-]+\s*)+/, "")
          .replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+)/, "")
          .replace(/\*\*([^*]+)\*\*/g, "$1")
          .replace(/`([^`]+)`/g, "$1")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .find((line) => line.length > 0) ?? "";
  return firstLine.length > MAX_NOTIFICATION_SUMMARY_CHARS
    ? `${firstLine.slice(0, MAX_NOTIFICATION_SUMMARY_CHARS)}…`
    : firstLine;
}

export function readActiveNotificationView(router: {
  readonly state: {
    readonly matches: ReadonlyArray<{
      readonly params?: unknown;
      readonly search?: unknown;
    }>;
    readonly location?: { readonly search?: unknown };
  };
}): ActiveNotificationView {
  const match = router.state.matches.at(-1);
  const params = (match?.params ?? {}) as {
    environmentId?: EnvironmentId;
    threadId?: ThreadId;
    botId?: BotId;
  };
  if (typeof params.botId === "string" && params.botId.length > 0) {
    const search = (match?.search ?? router.state.location?.search ?? {}) as Record<
      string,
      unknown
    >;
    return {
      kind: "bot",
      botId: params.botId,
      environmentId:
        typeof search["environmentId"] === "string" && search["environmentId"].trim() !== ""
          ? (search["environmentId"] as EnvironmentId)
          : undefined,
      sessionId:
        typeof search["sessionId"] === "string" && search["sessionId"].trim() !== ""
          ? search["sessionId"]
          : undefined,
      collaborationId:
        typeof search["collaborationId"] === "string" && search["collaborationId"].trim() !== ""
          ? search["collaborationId"]
          : undefined,
    };
  }
  if (params.environmentId !== undefined && params.threadId !== undefined) {
    return {
      kind: "thread",
      environmentId: params.environmentId,
      threadId: params.threadId,
    };
  }
  return { kind: "other" };
}

export function isBotDirectViewActive(
  view: ActiveNotificationView,
  target: {
    readonly environmentId: EnvironmentId;
    readonly botId: BotId;
    readonly sessionId: string;
  },
  context: {
    readonly primaryEnvironmentId: EnvironmentId | null;
    readonly bots: ReadonlyArray<BotRecord>;
  },
): boolean {
  if (view.kind !== "bot") return false;
  if ((view.environmentId ?? context.primaryEnvironmentId) !== target.environmentId) return false;
  if (view.botId !== target.botId) return false;
  if (view.collaborationId !== undefined) return false;
  if (view.sessionId !== undefined) return view.sessionId === target.sessionId;
  const bot = context.bots.find((candidate) => candidate.id === target.botId);
  const mainSessionId = bot ? resolveBotMainSessionId(bot) : undefined;
  return mainSessionId === target.sessionId;
}

export function isBotDispatchViewActive(
  view: ActiveNotificationView,
  environmentId: EnvironmentId,
  dispatch: BotDispatchRequest,
  context: {
    readonly primaryEnvironmentId: EnvironmentId | null;
    readonly bots: ReadonlyArray<BotRecord>;
  },
): boolean {
  const { source } = dispatch;
  const collaborationId = botCollaborationKey(source);
  if (
    view.kind === "bot" &&
    (view.environmentId ?? context.primaryEnvironmentId) === environmentId &&
    view.botId === dispatch.botId &&
    view.collaborationId === collaborationId
  ) {
    return true;
  }
  if (source.kind === "project") {
    return (
      view.kind === "thread" &&
      view.environmentId === environmentId &&
      view.threadId === source.threadId
    );
  }
  const sourceBot = context.bots.find((candidate) => candidate.id === source.botId);
  const sourceSessionId =
    source.sessionId ?? (sourceBot ? resolveBotMainSessionId(sourceBot) : undefined);
  if (!sourceSessionId) {
    return (
      view.kind === "bot" &&
      (view.environmentId ?? context.primaryEnvironmentId) === environmentId &&
      view.botId === source.botId &&
      view.collaborationId === undefined &&
      view.sessionId === undefined
    );
  }
  return isBotDirectViewActive(
    view,
    {
      environmentId,
      botId: source.botId,
      sessionId: sourceSessionId,
    },
    context,
  );
}

export function resolveBotDispatchClickTarget(
  environmentId: EnvironmentId,
  dispatch: BotDispatchRequest,
  context: {
    readonly bots: ReadonlyArray<BotRecord>;
    readonly threads: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>;
    readonly defaultSessionTitle: string;
  },
): BotNotificationNavigationTarget {
  const { source } = dispatch;
  const fallback: BotNotificationNavigationTarget = {
    to: "/bots/$botId",
    params: { botId: dispatch.botId },
    search: {
      environmentId,
      collaborationId: botCollaborationKey(source),
    },
  };
  if (source.kind === "project") {
    const thread = context.threads.get(source.threadId);
    if (thread !== undefined && thread.archivedAt === null && thread.deletedAt === null) {
      return {
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: source.threadId },
      };
    }
    return fallback;
  }
  const sourceBot = context.bots.find((candidate) => candidate.id === source.botId);
  if (!sourceBot) return fallback;
  const sourceSessionId = source.sessionId;
  if (!sourceSessionId) {
    return {
      to: "/bots/$botId",
      params: { botId: sourceBot.id },
      search: { environmentId },
    };
  }
  const sourceSession = botDirectSessions(sourceBot, context.defaultSessionTitle).find(
    (session) => session.id === sourceSessionId,
  );
  if (sourceSession && !sourceSession.archivedAt) {
    return {
      to: "/bots/$botId",
      params: { botId: sourceBot.id },
      search: { environmentId, sessionId: sourceSession.id },
    };
  }
  return fallback;
}

function directMessageKey(botId: BotId, sessionId: BotSessionId, messageId: string): string {
  return JSON.stringify([botId, sessionId, messageId]);
}

function directSessionToastKey(
  environmentId: EnvironmentId,
  botId: BotId,
  sessionId: BotSessionId,
): string {
  return `bot-session:${environmentId}:${botId}:${sessionId}`;
}

function dispatchCollaborationToastKey(
  environmentId: EnvironmentId,
  botId: BotId,
  collaborationId: string,
): string {
  return `bot-collab:${environmentId}:${botId}:${collaborationId}`;
}

function dispatchTerminalKey(dispatch: BotDispatchRequest): string {
  return `${dispatch.status}:${dispatch.previousAttempts?.length ?? 0}:${dispatch.updatedAt ?? dispatch.createdAt}`;
}

function isDirectBotMessage(message: BotChatMessage): boolean {
  return message.role === "bot" && message.dispatchId === undefined;
}

export function createBotNotificationGate(
  environmentId: EnvironmentId,
  options: {
    readonly defaultSessionTitle: () => string;
    readonly notify: (event: BotNotificationEvent) => void;
  },
) {
  let seeded = false;
  let reconnecting = false;

  // Direct message ids seen in any non-terminal state (so a reconnect transition notifies once).
  const runningMessageKeys = new Set<string>();
  // Direct message ids whose terminal outcome was already notified or seeded/skipped.
  const handledMessageKeys = new Set<string>();
  // Dispatches currently tracked as running/queued/paused/needs_confirmation.
  const activeDispatchIds = new Set<string>();
  // Latest terminal signature notified or seeded/skipped per dispatch id.
  const handledDispatchTerminal = new Map<string, string>();
  // Dispatch ids currently alerted for `needs_confirmation`.
  const notifiedNeedsConfirmation = new Set<string>();
  // Pending user input keys (`msg:${msgKey}:${requestId}` or `dispatch:${id}:${requestId}`)
  // already alerted or seeded; retained for the lifetime of the owning message/dispatch.
  const notifiedInputKeys = new Map<string, string>();

  const observe = (snapshot: BotListResult) => {
    const silentSeed = !seeded || reconnecting;
    const defaultTitle = options.defaultSessionTitle();
    const pendingEvents: BotNotificationEvent[] = [];

    const liveMessageKeys = new Set<string>();
    const liveDispatchIds = new Set<string>();

    for (const bot of snapshot.bots) {
      const sessions = botDirectSessions(bot, defaultTitle);
      for (const session of sessions) {
        const archived = Boolean(session.archivedAt);
        for (const message of session.messages) {
          if (!isDirectBotMessage(message)) continue;
          const msgKey = directMessageKey(bot.id, session.id, message.id);
          liveMessageKeys.add(msgKey);

          if (message.status === "running") {
            runningMessageKeys.add(msgKey);
            const inputs = message.pendingUserInputs ?? [];
            for (const input of inputs) {
              const inputKey = `msg:${msgKey}:${input.requestId}`;
              if (notifiedInputKeys.has(inputKey)) continue;
              notifiedInputKeys.set(inputKey, msgKey);
              if (!seeded || archived) continue;
              pendingEvents.push({
                kind: "direct",
                environmentId,
                botId: bot.id,
                botName: bot.name,
                sessionId: session.id,
                sessionTitle: session.title,
                messageId: message.id,
                status: "input",
                requestId: input.requestId,
                tagKey: directSessionToastKey(environmentId, bot.id, session.id),
                toastKey: directSessionToastKey(environmentId, bot.id, session.id),
                soundKind: "input",
              });
            }
            continue;
          }

          if (message.status === "interrupted") {
            runningMessageKeys.delete(msgKey);
            handledMessageKeys.add(msgKey);
            continue;
          }

          if (message.status === "completed" || message.status === "failed") {
            const wasRunning = runningMessageKeys.delete(msgKey);
            if (handledMessageKeys.has(msgKey)) continue;
            handledMessageKeys.add(msgKey);
            // Suppress historical messages on first load, and unseen already-settled messages on reconnect.
            if (archived || (!wasRunning && silentSeed)) continue;
            pendingEvents.push({
              kind: "direct",
              environmentId,
              botId: bot.id,
              botName: bot.name,
              sessionId: session.id,
              sessionTitle: session.title,
              messageId: message.id,
              status: message.status,
              tagKey: directSessionToastKey(environmentId, bot.id, session.id),
              toastKey: directSessionToastKey(environmentId, bot.id, session.id),
              soundKind: message.status === "completed" ? "completion" : "input",
            });
          }
        }
      }
    }

    for (const dispatch of snapshot.dispatches ?? []) {
      liveDispatchIds.add(dispatch.id);
      const archived = Boolean(dispatch.archivedAt);
      const collaborationId = botCollaborationKey(dispatch.source);
      const toastKey = dispatchCollaborationToastKey(
        environmentId,
        dispatch.botId,
        collaborationId,
      );
      const summary = cleanDispatchNotificationSummary(dispatch);

      if (dispatch.status === "needs_confirmation") {
        activeDispatchIds.add(dispatch.id);
        if (!notifiedNeedsConfirmation.has(dispatch.id)) {
          notifiedNeedsConfirmation.add(dispatch.id);
          if (seeded && !archived) {
            pendingEvents.push({
              kind: "collaboration",
              environmentId,
              dispatch,
              collaborationId,
              summary,
              status: "needs_confirmation",
              tagKey: toastKey,
              toastKey,
              soundKind: "input",
            });
          }
        }
        continue;
      }

      notifiedNeedsConfirmation.delete(dispatch.id);

      if (
        dispatch.status === "running" ||
        dispatch.status === "queued" ||
        dispatch.status === "paused"
      ) {
        activeDispatchIds.add(dispatch.id);
        if (dispatch.status === "running") {
          for (const input of dispatch.pendingUserInputs ?? []) {
            const inputKey = `dispatch:${dispatch.id}:${input.requestId}`;
            if (notifiedInputKeys.has(inputKey)) continue;
            notifiedInputKeys.set(inputKey, dispatch.id);
            if (!seeded || archived) continue;
            pendingEvents.push({
              kind: "collaboration",
              environmentId,
              dispatch,
              collaborationId,
              summary,
              status: "input",
              requestId: input.requestId,
              tagKey: toastKey,
              toastKey,
              soundKind: "input",
            });
          }
        }
        continue;
      }

      if (dispatch.status === "cancelled") {
        activeDispatchIds.delete(dispatch.id);
        handledDispatchTerminal.set(dispatch.id, dispatchTerminalKey(dispatch));
        continue;
      }

      // completed or failed
      const wasActive = activeDispatchIds.delete(dispatch.id);
      const terminalKey = dispatchTerminalKey(dispatch);
      if (handledDispatchTerminal.get(dispatch.id) === terminalKey) continue;
      handledDispatchTerminal.set(dispatch.id, terminalKey);
      if (!shouldNotifyDispatchSettlement(dispatch)) continue;
      if (!wasActive && silentSeed) continue;
      pendingEvents.push({
        kind: "collaboration",
        environmentId,
        dispatch,
        collaborationId,
        summary,
        status: dispatch.status,
        tagKey: toastKey,
        toastKey,
        soundKind: dispatch.status === "completed" ? "completion" : "input",
      });
    }

    // Prune deleted items so memory stays bounded while keeping active/handled items intact.
    for (const key of runningMessageKeys)
      if (!liveMessageKeys.has(key)) runningMessageKeys.delete(key);
    for (const key of handledMessageKeys)
      if (!liveMessageKeys.has(key)) handledMessageKeys.delete(key);
    for (const [key, ownerKey] of notifiedInputKeys) {
      if (key.startsWith("msg:")) {
        if (!liveMessageKeys.has(ownerKey)) notifiedInputKeys.delete(key);
      } else if (!liveDispatchIds.has(ownerKey)) {
        notifiedInputKeys.delete(key);
      }
    }
    for (const id of activeDispatchIds) if (!liveDispatchIds.has(id)) activeDispatchIds.delete(id);
    for (const id of notifiedNeedsConfirmation) {
      if (!liveDispatchIds.has(id)) notifiedNeedsConfirmation.delete(id);
    }
    for (const id of handledDispatchTerminal.keys()) {
      if (!liveDispatchIds.has(id)) handledDispatchTerminal.delete(id);
    }

    seeded = true;
    reconnecting = false;

    for (const event of pendingEvents) {
      options.notify(event);
    }
  };

  return {
    observe,
    setReconnecting() {
      reconnecting = true;
    },
    clear() {
      seeded = false;
      reconnecting = false;
      runningMessageKeys.clear();
      handledMessageKeys.clear();
      activeDispatchIds.clear();
      handledDispatchTerminal.clear();
      notifiedNeedsConfirmation.clear();
      notifiedInputKeys.clear();
    },
  };
}

export function isBotDirectConversationArchived(
  bots: ReadonlyArray<BotRecord>,
  botId: BotId,
  sessionId: BotSessionId,
  defaultSessionTitle: string,
): boolean {
  const bot = bots.find((candidate) => candidate.id === botId);
  if (!bot) return true;
  const session = botDirectSessions(bot, defaultSessionTitle).find(
    (candidate) => candidate.id === sessionId,
  );
  return !session || Boolean(session.archivedAt);
}

export function isBotCollaborationArchived(
  dispatches: ReadonlyArray<BotDispatchRequest>,
  botId: BotId,
  collaborationId: string,
): boolean {
  const matching = dispatches.filter(
    (entry) => entry.botId === botId && botCollaborationKey(entry.source) === collaborationId,
  );
  if (matching.length === 0) return true;
  return matching.every((entry) => Boolean(entry.archivedAt));
}
