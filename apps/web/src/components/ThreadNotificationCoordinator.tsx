import { msg } from "gt-react";
import { m } from "../i18n/messages";
import {
  type EnvironmentThreadShell,
  type PendingSubagentRequest,
  presentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { AnyRouter } from "@tanstack/react-router";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type {
  BotListResult,
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import { monitorHoldsWakeCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { ClientSettings } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
} from "lucide-react";

import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { isWindowsPlatform } from "../lib/utils";
import { environmentSummaries } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { serverEnvironment } from "../state/server";
import { environmentShell } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  notificationTag,
  playNotificationSound,
  setNotificationBadge,
  threadNotificationTag,
  unlockNotificationAudio,
} from "../threadNotifications";
import { resolveBackgroundThreadRequest } from "./backgroundThreadAnnouncement";
import { reopenBotTopSideTab } from "./bots/botSidebarPrefs";
import {
  createBotNotificationGate,
  isBotCollaborationArchived,
  isBotDirectConversationArchived,
  isBotDirectViewActive,
  isBotDispatchViewActive,
  readActiveNotificationView,
  resolveBotDispatchClickTarget,
  type ActiveNotificationView,
  type BotNotificationEvent,
} from "./BotNotificationCoordinator.logic";
import { resolveSidebarThreadStatus, type SidebarThreadStatus } from "./Sidebar.logic";
import {
  createThreadNotificationGate,
  isSnoozedForNotification,
  type ThreadNotificationKind,
  type ThreadNotificationObservation,
} from "./ThreadNotificationCoordinator.logic";
import { toastManager } from "./ui/toast";

interface NotificationState extends ThreadNotificationObservation {
  readonly raw: OrchestrationV2ThreadShell;
  readonly subagentRequest: PendingSubagentRequest | null;
  readonly thread: EnvironmentThreadShell;
  readonly status: SidebarThreadStatus;
}

type ToastId = ReturnType<typeof toastManager.add>;

interface OpenToastEntry {
  readonly environmentId: EnvironmentId;
  readonly toastId: ToastId;
  readonly threadKey?: string;
  readonly matchesActive: (view: ActiveNotificationView) => boolean;
  readonly isArchived?: () => boolean;
}

interface PendingDesktopNotification {
  readonly environmentId: EnvironmentId;
  readonly threadKey?: string;
  readonly isArchived?: () => boolean;
  readonly notification: Notification;
}

interface WatchedEnvironment {
  unsubscribe: () => void;
  previous: Map<ThreadId, NotificationState>;
  reconnecting: boolean;
  latestBots: BotListResult;
  readonly gate: ReturnType<typeof createThreadNotificationGate<ThreadId>>;
  readonly botGate: ReturnType<typeof createBotNotificationGate>;
}

/**
 * Turns thread and bot status transitions in every connected environment into sounds, in-app
 * toasts, and desktop notifications, and keeps the dock badge in step with the unread ones.
 */
export function startThreadNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const pending = new Map<string, PendingDesktopNotification>();
  const watched = new Map<EnvironmentId, WatchedEnvironment>();

  const trackNotification = (entry: PendingDesktopNotification) => {
    pending.get(entry.notification.tag)?.notification.close();
    pending.set(entry.notification.tag, entry);
    setNotificationBadge(pending.size);
  };
  // Open toasts by logical key, so opening the conversation, archiving it, or removing its environment closes them.
  const openToasts = new Map<string, Array<OpenToastEntry>>();
  const forgetToast = (key: string, toastId: ToastId) => {
    const remaining = (openToasts.get(key) ?? []).filter((item) => item.toastId !== toastId);
    if (remaining.length === 0) openToasts.delete(key);
    else openToasts.set(key, remaining);
  };
  const closeToasts = (shouldClose: (key: string, item: OpenToastEntry) => boolean) => {
    for (const [key, entries] of openToasts) {
      const kept: OpenToastEntry[] = [];
      for (const item of entries) {
        if (shouldClose(key, item)) toastManager.close(item.toastId);
        else kept.push(item);
      }
      if (kept.length === 0) openToasts.delete(key);
      else openToasts.set(key, kept);
    }
  };
  const recordToast = (key: string, entry: OpenToastEntry) => {
    openToasts.set(key, [...(openToasts.get(key) ?? []), entry]);
  };
  const activeView = () => readActiveNotificationView(router);
  const botViewContext = (environmentId: EnvironmentId) => ({
    primaryEnvironmentId: registry.get(primaryEnvironmentIdAtom),
    bots: watched.get(environmentId)?.latestBots.bots ?? [],
  });
  const closeOpenedToasts = () => {
    const view = activeView();
    if (view.kind === "other") return;
    closeToasts((_key, item) => item.matchesActive(view));
  };
  const closeArchivedBotPending = (environmentId: EnvironmentId) => {
    closeToasts(
      (_key, item) => item.environmentId === environmentId && item.isArchived?.() === true,
    );
    const count = pending.size;
    for (const [tag, entry] of pending) {
      if (entry.environmentId !== environmentId || entry.isArchived?.() !== true) continue;
      entry.notification.close();
      pending.delete(tag);
    }
    if (count !== pending.size) setNotificationBadge(pending.size);
  };
  // A notification shown before the tag filter turned on must not stay on screen. While hiding,
  // one whose thread left the live list (archived) cannot be judged, so it closes too.
  const closeHiddenPending = () => {
    const hidden = registry.get(environmentThreadShells.hiddenThreadKeysAtom);
    const live = registry.get(environmentThreadShells.anyEnvironmentHidingAtom)
      ? new Set(registry.get(environmentThreadShells.threadRefsAtom).map(threadKey))
      : null;
    const shouldClose = (key: string | undefined) =>
      key !== undefined && (hidden.has(key) || (live !== null && !live.has(key)));
    closeToasts((_key, item) => shouldClose(item.threadKey));
    const count = pending.size;
    for (const [tag, entry] of pending) {
      if (!shouldClose(entry.threadKey)) continue;
      entry.notification.close();
      pending.delete(tag);
    }
    if (count !== pending.size) setNotificationBadge(pending.size);
  };
  const clearPending = () => {
    for (const { notification } of pending.values()) notification.close();
    pending.clear();
    setNotificationBadge(0);
  };

  const isWindowFocused = () => document.visibilityState === "visible" && document.hasFocus();

  const present = (
    environmentId: EnvironmentId,
    state: NotificationState,
    kind: ThreadNotificationKind,
  ) => {
    const { thread, status } = state;
    const currentThreadKey = threadKey({ environmentId, threadId: thread.id });
    if (registry.get(environmentThreadShells.hiddenThreadKeysAtom).has(currentThreadKey)) return;
    const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
    const view = activeView();
    const title =
      kind === "completion"
        ? m(msg("Thread completed"))
        : status === "approval"
          ? m(msg("Approval needed"))
          : status === "limited"
            ? m(msg("Usage limit reached"))
            : status === "failed"
              ? m(msg("Thread failed"))
              : status === "request"
                ? m(msg("Guest request"))
                : m(msg("Input needed"));
    if (hasNotificationSound(mode)) {
      void playNotificationSound(kind, () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    if (
      inAppNotificationsEnabled &&
      isWindowFocused() &&
      !(
        view.kind === "thread" &&
        view.environmentId === environmentId &&
        view.threadId === thread.id
      )
    ) {
      const toastId: ToastId = toastManager.add({
        onRemove: (): void => forgetToast(currentThreadKey, toastId),
        type: kind === "completion" ? "success" : status === "failed" ? "error" : "warning",
        title,
        description: thread.title,
        data: {
          hideCopyButton: true,
          leadingIcon:
            kind === "completion" ? (
              <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
            ) : status === "approval" ? (
              <ShieldQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
            ) : status === "limited" ? (
              <CircleAlertIcon aria-hidden className="size-4 text-warning-foreground" />
            ) : status === "failed" ? (
              <CircleAlertIcon aria-hidden className="size-4 text-destructive-foreground" />
            ) : (
              <MessageCircleQuestionIcon aria-hidden className="size-4 text-info-foreground" />
            ),
        },
        actionProps: {
          children: m(msg("Open thread")),
          onClick: () => {
            toastManager.close(toastId);
            void router.navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId, threadId: thread.id },
            });
          },
        },
      });
      recordToast(currentThreadKey, {
        environmentId,
        toastId,
        threadKey: currentThreadKey,
        matchesActive: (nextView) =>
          nextView.kind === "thread" &&
          nextView.environmentId === environmentId &&
          nextView.threadId === thread.id,
      });
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      isWindowFocused() ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    try {
      const notification = new Notification(title, {
        body: thread.title,
        tag: threadNotificationTag(environmentId, thread.id),
        silent: true,
        // Windows drops clicks after a toast moves into Notification Center.
        requireInteraction: kind === "completion" && isWindowsPlatform(navigator.platform),
      });
      trackNotification({ environmentId, threadKey: currentThreadKey, notification });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: thread.id },
        });
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  const navigateForBotEvent = (event: BotNotificationEvent) => {
    if (event.kind === "direct") {
      reopenBotTopSideTab(event.environmentId, event.botId, event.sessionId);
      void router.navigate({
        to: "/bots/$botId",
        params: { botId: event.botId },
        search: { environmentId: event.environmentId, sessionId: event.sessionId },
      });
      return;
    }
    const envEntry = watched.get(event.environmentId);
    const threads = new Map<ThreadId, OrchestrationV2ThreadShell>();
    if (envEntry) {
      for (const [threadId, state] of envEntry.previous) {
        threads.set(threadId, state.raw);
      }
    }
    const target = resolveBotDispatchClickTarget(event.environmentId, event.dispatch, {
      bots: envEntry?.latestBots.bots ?? [],
      threads,
      defaultSessionTitle: m(msg("主对话")),
    });
    if (target.to === "/$environmentId/$threadId") {
      void router.navigate({ to: target.to, params: target.params });
      return;
    }
    void router.navigate({
      to: target.to,
      params: target.params,
      search: target.search,
    });
  };

  const presentBot = (event: BotNotificationEvent) => {
    const view = activeView();
    const focused = isWindowFocused();
    const matchesActive = (nextView: ActiveNotificationView) => {
      const ctx = botViewContext(event.environmentId);
      return event.kind === "direct"
        ? isBotDirectViewActive(
            nextView,
            {
              environmentId: event.environmentId,
              botId: event.botId,
              sessionId: event.sessionId,
            },
            ctx,
          )
        : isBotDispatchViewActive(nextView, event.environmentId, event.dispatch, ctx);
    };
    if (focused && matchesActive(view)) return;

    const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
    const name = event.kind === "direct" ? event.botName : event.dispatch.botName;
    const title =
      event.status === "completed"
        ? m(msg("{name} completed", { name }))
        : event.status === "failed"
          ? m(msg("{name} failed", { name }))
          : event.status === "needs_confirmation"
            ? m(msg("{name} needs confirmation", { name }))
            : m(msg("{name} needs input", { name }));
    const body = event.kind === "direct" ? event.sessionTitle : event.summary;
    const isArchived = () => {
      const envEntry = watched.get(event.environmentId);
      if (!envEntry) return true;
      return event.kind === "direct"
        ? isBotDirectConversationArchived(
            envEntry.latestBots.bots,
            event.botId,
            event.sessionId,
            m(msg("主对话")),
          )
        : isBotCollaborationArchived(
            envEntry.latestBots.dispatches ?? [],
            event.dispatch.botId,
            event.collaborationId,
          );
    };

    if (hasNotificationSound(mode)) {
      void playNotificationSound(event.soundKind, () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }

    if (inAppNotificationsEnabled && focused) {
      const toastId: ToastId = toastManager.add({
        onRemove: (): void => forgetToast(event.toastKey, toastId),
        type:
          event.status === "completed"
            ? "success"
            : event.status === "failed"
              ? "error"
              : "warning",
        title,
        description: body || undefined,
        data: {
          hideCopyButton: true,
          leadingIcon:
            event.status === "completed" ? (
              <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
            ) : event.status === "failed" ? (
              <CircleAlertIcon aria-hidden className="size-4 text-destructive-foreground" />
            ) : event.status === "needs_confirmation" ? (
              <ShieldQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
            ) : (
              <MessageCircleQuestionIcon aria-hidden className="size-4 text-info-foreground" />
            ),
        },
        actionProps: {
          children: m(msg("Open conversation")),
          onClick: () => {
            toastManager.close(toastId);
            navigateForBotEvent(event);
          },
        },
      });
      recordToast(event.toastKey, {
        environmentId: event.environmentId,
        toastId,
        matchesActive,
        isArchived,
      });
      return;
    }

    if (
      !hasDesktopNotifications(mode) ||
      focused ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    try {
      const notification = new Notification(title, {
        body,
        tag: notificationTag(event.tagKey),
        silent: true,
        // Windows drops clicks after a toast moves into Notification Center.
        requireInteraction:
          event.soundKind === "completion" && isWindowsPlatform(navigator.platform),
      });
      trackNotification({ environmentId: event.environmentId, isArchived, notification });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        navigateForBotEvent(event);
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  const observeThreads = (
    environmentId: EnvironmentId,
    entry: WatchedEnvironment,
    threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  ) => {
    const previous = entry.previous;
    const next = new Map<ThreadId, NotificationState>();
    // A parent here also hears of what its tasks on linked environments ask.
    const subagentRequests = registry.get(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
    );
    const delegatedUnderParent = registry.get(environmentThreadShells.delegatedUnderParentAtom);
    const changed: Array<[NotificationState | undefined, NotificationState]> = [];
    for (const rawThread of threads) {
      if (
        isShownUnderParent(
          { environmentId, threadId: rawThread.id },
          rawThread.lineage,
          delegatedUnderParent,
        )
      ) {
        continue;
      }
      const prior = previous.get(rawThread.id);
      const subagentRequest = subagentRequests.get(rawThread.id) ?? null;
      if (
        !entry.reconnecting &&
        prior?.raw === rawThread &&
        prior.subagentRequest === subagentRequest
      ) {
        next.set(rawThread.id, prior);
        continue;
      }
      const thread = presentThreadShell(environmentId, rawThread, subagentRequest);
      let status = resolveSidebarThreadStatus(thread);
      if (status === "ready" && thread.latestRun?.status === "failed") status = "failed";
      const needsAttention =
        status === "input" ||
        status === "request" ||
        status === "approval" ||
        status === "failed" ||
        status === "limited";
      const requestId = needsAttention ? resolveBackgroundThreadRequest(thread).requestId : null;
      // Queued messages become the latest run while a request stays pending, so a request
      // with an id is keyed by that id alone and announces once.
      const attention = !needsAttention
        ? null
        : requestId !== null
          ? `${status}:${requestId}`
          : `${thread.latestRun?.runId ?? ""}:${status}`;
      const completed = status === "ready" && thread.latestRun?.status === "completed";
      const settled = completed && !monitorHoldsWakeCompletion(rawThread);
      const parsedCompletedAt = Date.parse(thread.latestRun?.completedAt ?? "");
      const completedAt = Number.isFinite(parsedCompletedAt) ? parsedCompletedAt : null;
      const state = {
        raw: rawThread,
        subagentRequest,
        thread,
        status,
        attention,
        requestId,
        settled,
        completedAt: settled ? completedAt : null,
        backgroundWake: rawThread.latestRunBackgroundWake === true,
      };
      next.set(thread.id, state);
      changed.push([prior, state]);
    }
    entry.reconnecting = false;
    entry.previous = next;
    entry.gate.retain(new Set(next.keys()));
    const now = Date.now();
    for (const [prior, state] of changed) {
      entry.gate.observe(state.thread.id, prior, state, {
        archived: state.thread.archivedAt !== null,
        quiet: state.raw.latestRunStopRequested === true,
        snoozed: isSnoozedForNotification(state.thread, state.completedAt, now),
      });
    }
  };

  const watchEnvironment = (environmentId: EnvironmentId): WatchedEnvironment => {
    const entry: WatchedEnvironment = {
      previous: new Map(),
      reconnecting: false,
      latestBots: { bots: [], dispatches: [] },
      unsubscribe: () => {},
      gate: createThreadNotificationGate<ThreadId>((threadId, kind) => {
        const state = entry.previous.get(threadId);
        if (state) present(environmentId, state, kind);
      }),
      botGate: createBotNotificationGate(environmentId, {
        defaultSessionTitle: () => m(msg("主对话")),
        notify: presentBot,
      }),
    };
    let threads: ReadonlyArray<OrchestrationV2ThreadShell> | null = null;
    const unsubscribeShell = registry.subscribe(
      environmentShell.stateValueAtom(environmentId),
      (shell) => {
        threads =
          shell.status === "live" && Option.isSome(shell.snapshot)
            ? shell.snapshot.value.threads
            : null;
        if (threads !== null) {
          observeThreads(environmentId, entry, threads);
          return;
        }
        entry.reconnecting = true;
        entry.botGate.setReconnecting();
        entry.gate.pause();
      },
      { immediate: true },
    );
    const unsubscribeBots = registry.subscribe(
      serverEnvironment.botsLive({ environmentId, input: {} }),
      (result) => {
        if (!AsyncResult.isSuccess(result)) {
          entry.botGate.setReconnecting();
          return;
        }
        entry.latestBots = result.value;
        entry.botGate.observe(result.value);
        closeArchivedBotPending(environmentId);
      },
      { immediate: true },
    );
    const reobserve = () => {
      if (threads !== null) observeThreads(environmentId, entry, threads);
    };
    const unsubscribeRequests = registry.subscribe(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
      reobserve,
    );
    const unsubscribeDelegated = registry.subscribe(
      environmentThreadShells.delegatedUnderParentAtom,
      reobserve,
    );
    entry.unsubscribe = () => {
      unsubscribeShell();
      unsubscribeBots();
      unsubscribeRequests();
      unsubscribeDelegated();
      entry.gate.clear();
      entry.botGate.clear();
    };
    return entry;
  };

  const syncEnvironments = () => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const enabled = notificationMode !== "off" || inAppNotificationsEnabled;
    if (!enabled) closeToasts(() => true);
    const environmentIds = enabled ? registry.get(environmentSummaries.environmentIdsAtom) : [];
    const activeIds = new Set(environmentIds);
    for (const [environmentId, entry] of watched) {
      if (activeIds.has(environmentId)) continue;
      entry.unsubscribe();
      watched.delete(environmentId);
    }
    for (const environmentId of environmentIds) {
      if (!watched.has(environmentId)) watched.set(environmentId, watchEnvironment(environmentId));
    }
  };

  const pruneRemovedEnvironments = () => {
    const activeIds = new Set(registry.get(environmentSummaries.environmentIdsAtom));
    closeToasts((_key, item) => !activeIds.has(item.environmentId));
    const count = pending.size;
    for (const [tag, entry] of pending) {
      if (activeIds.has(entry.environmentId)) continue;
      entry.notification.close();
      pending.delete(tag);
    }
    if (count !== pending.size) setNotificationBadge(pending.size);
  };

  // Listeners that only exist for some notification modes, rebuilt when the mode changes.
  let appliedMode: ClientSettings["notificationMode"] | null = null;
  let stopModeListeners = () => {};
  const applyMode = () => {
    const nextMode = getClientSettings().notificationMode;
    if (nextMode === appliedMode) return;
    appliedMode = nextMode;
    stopModeListeners();
    clearPending();
    const stops: Array<() => void> = [];
    if (hasDesktopNotifications(nextMode)) {
      const unsubscribeBadgeClear = window.desktopBridge?.onNotificationBadgeClear(clearPending);
      window.addEventListener("focus", clearPending);
      stops.push(() => {
        unsubscribeBadgeClear?.();
        window.removeEventListener("focus", clearPending);
        clearPending();
      });
    }
    if (hasNotificationSound(nextMode)) {
      // Electron's default autoplay policy needs no gesture, unlike browsers.
      if (window.desktopBridge) unlockNotificationAudio();
      document.addEventListener("pointerdown", unlockNotificationAudio);
      document.addEventListener("keydown", unlockNotificationAudio);
      stops.push(() => {
        document.removeEventListener("pointerdown", unlockNotificationAudio);
        document.removeEventListener("keydown", unlockNotificationAudio);
      });
    }
    stopModeListeners = () => {
      for (const stop of stops) stop();
    };
  };

  const onSettings = () => {
    applyMode();
    syncEnvironments();
  };
  const unsubscribeSettings = subscribeClientSettings(onSettings);
  const unsubscribeEnvironmentIds = registry.subscribe(
    environmentSummaries.environmentIdsAtom,
    () => {
      pruneRemovedEnvironments();
      syncEnvironments();
    },
  );
  const unsubscribeHidden = [
    registry.subscribe(environmentThreadShells.hiddenThreadKeysAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.anyEnvironmentHidingAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.threadRefsAtom, closeHiddenPending),
  ];
  const unsubscribeRoute = router.subscribe("onResolved", closeOpenedToasts);
  onSettings();

  return () => {
    unsubscribeSettings();
    unsubscribeEnvironmentIds();
    for (const unsubscribe of unsubscribeHidden) unsubscribe();
    unsubscribeRoute();
    for (const entry of watched.values()) entry.unsubscribe();
    watched.clear();
    stopModeListeners();
    closeToasts(() => true);
  };
}
