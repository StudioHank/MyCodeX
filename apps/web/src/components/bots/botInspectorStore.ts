import type { BotId, EnvironmentId } from "@t3tools/contracts";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useRef } from "react";
import { create } from "zustand";

const BOT_MENTION_DRAG_THRESHOLD_PX = 5;

export interface BotMentionPointerPoint {
  readonly x: number;
  readonly y: number;
}

export interface BotInspectorTarget {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly requestedGrowthId?: string | undefined;
}

interface BotInspectorState {
  readonly target: BotInspectorTarget | null;
  readonly open: (target: BotInspectorTarget) => void;
  readonly close: () => void;
}

export const useBotInspectorStore = create<BotInspectorState>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}));

export function openBotInspector(target: BotInspectorTarget) {
  useBotInspectorStore.getState().open(target);
}

export function closeBotInspector() {
  useBotInspectorStore.getState().close();
}

export function isBotMentionPointerDrag(
  start: BotMentionPointerPoint | null,
  end: BotMentionPointerPoint,
  thresholdPx = BOT_MENTION_DRAG_THRESHOLD_PX,
): boolean {
  if (!start) return false;
  return Math.hypot(end.x - start.x, end.y - start.y) > thresholdPx;
}

function hasNonEmptyTextSelection(
  selection: Pick<Selection, "isCollapsed" | "toString"> | null,
): boolean {
  if (!selection || selection.isCollapsed) return false;
  return selection.toString().length > 0;
}

export function shouldOpenBotMentionClick(input: {
  readonly button: number;
  readonly detail: number;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly dragged: boolean;
  readonly selection: Pick<Selection, "isCollapsed" | "toString"> | null;
}): boolean {
  if (input.button !== 0) return false;
  if (input.metaKey || input.ctrlKey || input.shiftKey || input.altKey) return false;
  // Keyboard activation on a button dispatches click with detail === 0.
  if (input.detail === 0) return true;
  if (input.dragged) return false;
  if (hasNonEmptyTextSelection(input.selection)) return false;
  return true;
}

export function useBotMentionPressHandlers(onOpen: () => void) {
  const pointerDownRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly pointerId: number;
  } | null>(null);
  const draggedRef = useRef(false);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) {
      pointerDownRef.current = null;
      draggedRef.current = false;
      return;
    }
    pointerDownRef.current = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
    draggedRef.current = false;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const start = pointerDownRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (isBotMentionPointerDrag(start, { x: event.clientX, y: event.clientY })) {
      draggedRef.current = true;
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (
      start &&
      start.pointerId === event.pointerId &&
      isBotMentionPointerDrag(start, { x: event.clientX, y: event.clientY })
    ) {
      draggedRef.current = true;
    }
  };

  const onPointerCancel = () => {
    pointerDownRef.current = null;
    draggedRef.current = true;
  };

  const onClick = (event: ReactMouseEvent<HTMLElement>) => {
    const dragged = draggedRef.current;
    draggedRef.current = false;
    pointerDownRef.current = null;
    if (
      !shouldOpenBotMentionClick({
        button: event.button,
        detail: event.detail,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        dragged,
        selection: typeof window === "undefined" ? null : window.getSelection(),
      })
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onOpen();
  };

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClick };
}
