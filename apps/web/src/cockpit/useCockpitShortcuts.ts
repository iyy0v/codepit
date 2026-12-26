import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { addAgentTab, addTerminalTab, openCockpitTab } from "./cockpitNavigation";
import { readCockpitState, type CockpitAgentTab, type CockpitWorkspace } from "./cockpitStore";
import type { CockpitUrgency } from "./cockpitStatus";
import type { RouteCockpitTab } from "./useRouteCockpitTab";

export interface CockpitAttentionEntry {
  readonly workspace: CockpitWorkspace;
  readonly tab: CockpitAgentTab;
  readonly urgency: CockpitUrgency;
}

/** Opens the most urgent agent tab other than the one shown; false when nothing waits. */
export function jumpToNextAttention(
  router: AnyRouter,
  attention: ReadonlyArray<CockpitAttentionEntry>,
  currentTabId: string | null,
): boolean {
  const next = attention.find((entry) => entry.urgency >= 2 && entry.tab.id !== currentTabId);
  if (!next) return false;
  openCockpitTab(router, next.workspace, next.tab);
  return true;
}

/**
 * Alt+1…9 tab N · Ctrl+PageUp/PageDown previous/next tab · Alt+` next agent that needs you ·
 * Alt+Shift+A new agent tab · Alt+Shift+T new terminal tab · Alt+\ toggle split.
 */
export function useCockpitShortcuts(
  current: RouteCockpitTab | null,
  attention: ReadonlyArray<CockpitAttentionEntry>,
) {
  const router = useRouter();
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.metaKey) return;
    const workspace = current
      ? readCockpitState().workspaces.find((candidate) => candidate.id === current.workspace.id)
      : undefined;
    const handled = (() => {
      if (event.altKey && !event.ctrlKey && event.code === "Backquote") {
        return jumpToNextAttention(router, attention, current?.tab.id ?? null);
      }
      if (!workspace || !current) return false;
      const index = workspace.tabs.findIndex((tab) => tab.id === current.tab.id);
      if (event.altKey && !event.ctrlKey && !event.shiftKey && /^Digit[1-9]$/.test(event.code)) {
        const tab = workspace.tabs[Number(event.code.slice(5)) - 1];
        if (tab) openCockpitTab(router, workspace, tab);
        return tab !== undefined;
      }
      if (event.ctrlKey && !event.altKey && (event.key === "PageUp" || event.key === "PageDown")) {
        const step = event.key === "PageDown" ? 1 : -1;
        const count = workspace.tabs.length;
        const tab = workspace.tabs[(index + step + count) % count];
        if (tab) openCockpitTab(router, workspace, tab);
        return tab !== undefined;
      }
      if (event.altKey && event.shiftKey && event.code === "KeyA") {
        void addAgentTab(router, workspace);
        return true;
      }
      if (event.altKey && event.shiftKey && event.code === "KeyT") {
        addTerminalTab(router, workspace);
        return true;
      }
      if (event.altKey && !event.shiftKey && event.code === "Backslash") {
        const terminal = workspace.tabs.find(
          (tab) => tab.kind === "terminal" && tab.id !== current.tab.id,
        );
        readCockpitState().setSplitTab(
          workspace.id,
          workspace.splitTabId ? null : (terminal?.id ?? null),
        );
        return true;
      }
      return false;
    })();
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window key listener for cockpit shortcuts
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    // Capture phase, so the shortcuts also work while a terminal has focus.
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
}
