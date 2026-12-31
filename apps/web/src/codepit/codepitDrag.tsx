import { useRouter } from "@tanstack/react-router";
import type { DragEvent } from "react";
import { create } from "zustand";

import { cn } from "../lib/utils";
import { canMoveTab, sidebarRows, type Beside } from "./codepitMoves";
import { openCodepitTab } from "./codepitNavigation";
import { readCodepitState } from "./codepitStore";

/**
 * Dragging topics, workspaces, tabs and the rail's tools. The sidebar and the tab bar sit in different
 * parts of the page, so this uses the browser's own drag and drop: a tab picked up in one can land
 * in the other.
 */
type DragItem = {
  readonly kind: "topic" | "workspace" | "tab" | "tool";
  readonly id: string;
};

interface DropTarget {
  readonly kind: "workspace" | "tab" | "topic" | "tool";
  readonly id: string;
  readonly place: "before" | "after" | "into";
}

const DRAG_TYPE = "application/x-codepit-item";

const useDragStore = create<{ readonly item: DragItem | null; readonly target: DropTarget | null }>(
  () => ({ item: null, target: null }),
);

const endDrag = () => useDragStore.setState({ item: null, target: null });

function setTarget(next: DropTarget | null) {
  const { target } = useDragStore.getState();
  if (target?.kind === next?.kind && target?.id === next?.id && target?.place === next?.place) {
    return;
  }
  useDragStore.setState({ target: next });
}

/** Props that let an element be picked up. */
export function dragSource(kind: DragItem["kind"], id: string, enabled = true) {
  return {
    draggable: enabled,
    onDragStart: (event: DragEvent) => {
      event.stopPropagation();
      event.dataTransfer.setData(DRAG_TYPE, id);
      event.dataTransfer.effectAllowed = "move";
      // Chromium ends a drag whose source moves while it starts, so the page reacts afterwards.
      setTimeout(() => useDragStore.setState({ item: { kind, id }, target: null }));
    },
    onDragEnd: endDrag,
  };
}

/** "end" is the space below the sidebar's last row. */
type DropZoneKind = DropTarget["kind"] | "end";

/** Marks an element as a place to drop on. */
export const dropZone = (kind: DropZoneKind, id: string) => ({
  "data-codepit-drop": kind,
  "data-codepit-drop-id": id,
});

/** Whether a topic shows workspaces under its heading. */
function isTopicOpen(topicId: string) {
  const { topics, workspaces } = readCodepitState();
  return (
    topics.some((topic) => topic.id === topicId && !topic.collapsed) &&
    workspaces.some((workspace) => workspace.topicId === topicId && !workspace.archivedAt)
  );
}

/** Below the last topic or loose workspace on screen. */
function endTarget(): DropTarget | null {
  const state = readCodepitState();
  const shown = sidebarRows(state).filter(
    (id) => !state.workspaces.some((workspace) => workspace.id === id && workspace.archivedAt),
  );
  const id = shown.at(-1);
  if (id === undefined) return null;
  const kind = state.topics.some((topic) => topic.id === id) ? "topic" : "workspace";
  return { kind, id, place: "after" };
}

/** Where a dragged topic lands: a topic's rows all count as that topic, so it never splits one. */
function topicTargetAt(
  kind: DropTarget["kind"],
  id: string,
  place: "before" | "after",
): DropTarget | null {
  if (kind === "topic") return { kind, id, place: isTopicOpen(id) ? "before" : place };
  const over = readCodepitState().workspaces.find((workspace) =>
    kind === "tab" ? workspace.tabs.some((tab) => tab.id === id) : workspace.id === id,
  );
  if (over === undefined) return null;
  if (over.topicId !== null) return { kind: "topic", id: over.topicId, place: "after" };
  return { kind: "workspace", id: over.id, place: kind === "tab" ? "after" : place };
}

/** What the pointer is over: undefined between rows, null where the item can't go. */
function targetAt(
  event: DragEvent,
  item: DragItem,
  axis: "x" | "y",
): DropTarget | null | undefined {
  const zone =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>("[data-codepit-drop]")
      : null;
  const kind = zone?.dataset.codepitDrop as DropZoneKind | undefined;
  const id = zone?.dataset.codepitDropId;
  if (!zone || kind === undefined || id === undefined) return undefined;
  const rect = zone.getBoundingClientRect();
  const past =
    axis === "y"
      ? event.clientY > rect.top + rect.height / 2
      : event.clientX > rect.left + rect.width / 2;
  const place = past ? "after" : "before";
  if (item.kind === "tool" || kind === "tool") {
    return item.kind === kind && id !== item.id ? { kind, id, place } : null;
  }
  if (kind === "end" || item.kind === "topic") {
    // The tab bar has no topics to order, and a tab is always in a workspace.
    if (axis === "x" || item.kind === "tab") return null;
    const target = kind === "end" ? endTarget() : topicTargetAt(kind, id, place);
    return target?.id === item.id ? null : target;
  }
  const { workspaces } = readCodepitState();
  const holderOf = (tabId: string) =>
    workspaces.find((workspace) => workspace.tabs.some((tab) => tab.id === tabId));

  if (item.kind === "workspace") {
    if (kind === "topic") {
      // The heading's edges are for a place next to the topic, the rest for one in it.
      const part = (event.clientY - rect.top) / rect.height;
      if (part < 1 / 3) return { kind, id, place: "before" };
      return { kind, id, place: part > 2 / 3 && !isTopicOpen(id) ? "after" : "into" };
    }
    // The open workspace's tabs are part of its row.
    const over = kind === "tab" ? holderOf(id)?.id : id;
    if (over === undefined || over === item.id) return null;
    return { kind: "workspace", id: over, place: kind === "tab" ? "after" : place };
  }

  if (kind === "topic" || id === item.id) return null;
  const from = holderOf(item.id);
  const to = kind === "tab" ? holderOf(id) : workspaces.find((workspace) => workspace.id === id);
  const tab = from?.tabs.find((candidate) => candidate.id === item.id);
  if (!from || !to || !tab || !canMoveTab(tab, from, to)) return null;
  if (kind === "tab") return { kind, id, place };
  return from === to ? null : { kind, id, place: "into" };
}

/**
 * Props for the container whose rows are dropped on. `shownTabId` is the tab on screen; `onTool`
 * gets a dropped tool.
 */
export function useDropArea(
  axis: "x" | "y",
  shownTabId: string | null,
  onTool?: (id: string, beside: Beside) => void,
) {
  const router = useRouter();
  const drop = (item: DragItem, target: DropTarget) => {
    const state = readCodepitState();
    const beside = target.place === "into" ? null : { id: target.id, place: target.place };
    if (item.kind === "tool") {
      if (beside !== null) onTool?.(item.id, beside);
      return;
    }
    if (item.kind === "topic") {
      if (beside !== null) state.moveTopic(item.id, beside);
      return;
    }
    if (item.kind === "workspace") {
      const topicId =
        target.kind === "topic"
          ? target.place === "into"
            ? target.id
            : null
          : (state.workspaces.find((workspace) => workspace.id === target.id)?.topicId ?? null);
      state.moveWorkspace(item.id, topicId, beside);
      return;
    }
    const holderOf = (tabId: string) =>
      readCodepitState().workspaces.find((each) => each.tabs.some((tab) => tab.id === tabId));
    const from = holderOf(item.id);
    const to = target.kind === "tab" ? holderOf(target.id)?.id : target.id;
    if (to === undefined) return;
    state.moveTab(item.id, to, beside);
    // The tab on screen stays on screen, in its new workspace.
    const holder = holderOf(item.id);
    const tab = holder?.tabs.find((candidate) => candidate.id === item.id);
    if (holder && tab && holder.id !== from?.id && item.id === shownTabId) {
      openCodepitTab(router, holder, tab);
    }
  };
  return {
    onDragOver: (event: DragEvent) => {
      const { item, target } = useDragStore.getState();
      if (item === null) return;
      const next = targetAt(event, item, axis);
      // Between rows the last place still counts, so the line doesn't blink.
      if (next !== undefined) setTarget(next);
      if ((next === undefined ? target : next) === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    onDragLeave: (event: DragEvent) => {
      const to = event.relatedTarget;
      if (!(to instanceof Node && event.currentTarget.contains(to))) setTarget(null);
    },
    onDrop: (event: DragEvent) => {
      const { item, target } = useDragStore.getState();
      if (item === null) return;
      event.preventDefault();
      // The dropped row can leave the page, and then it never hears its drag end.
      endDrag();
      if (target !== null) drop(item, target);
    },
  };
}

export const useIsDragged = (id: string) => useDragStore((state) => state.item?.id === id);

/** Where a drop on this element would land, while something is held over it. */
export const useDropPlace = (kind: DropTarget["kind"], id: string) =>
  useDragStore((state) =>
    state.target?.kind === kind && state.target.id === id ? state.target.place : null,
  );

/** The line where the dragged row or tab will land. */
export function DropLine(props: {
  readonly axis: "x" | "y";
  readonly place: ReturnType<typeof useDropPlace>;
}) {
  if (props.place === null || props.place === "into") return null;
  const before = props.place === "before";
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute z-20 rounded-full bg-primary",
        props.axis === "y"
          ? cn("inset-x-1 h-0.5", before ? "-top-px" : "-bottom-px")
          : cn("inset-y-0.5 w-0.5", before ? "-start-px" : "-end-px"),
      )}
    />
  );
}

/** Drawn on what the dragged row or tab would go into. */
export const DROP_INTO = "ring-2 ring-inset ring-primary";
