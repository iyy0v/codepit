import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AnyRouter } from "@tanstack/react-router";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { createNewThreadHandler } from "../hooks/useHandleNewThread";
import { randomUUID } from "../lib/utils";
import { readThreadShell } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  readCockpitState,
  type CockpitAgentTab,
  type CockpitTab,
  type CockpitWorkspace,
} from "./cockpitStore";

function agentTabHasThread(tab: CockpitAgentTab): boolean {
  return readThreadShell(scopeThreadRef(tab.environmentId, tab.threadId)) !== null;
}

/** Shows a tab: agent tabs open their thread (or unsent draft), terminal tabs their own page. */
export function openCockpitTab(router: AnyRouter, workspace: CockpitWorkspace, tab: CockpitTab) {
  readCockpitState().setActiveTab(workspace.id, tab.id);
  if (tab.kind === "terminal") {
    void router.navigate({
      to: "/cockpit/$workspaceId/$tabId",
      params: { workspaceId: workspace.id, tabId: tab.id },
    });
    return;
  }
  if (!agentTabHasThread(tab) && tab.draftId !== null) {
    const draftId = DraftId.make(tab.draftId);
    if (useComposerDraftStore.getState().getDraftSession(draftId) !== null) {
      void router.navigate({ to: "/draft/$draftId", params: { draftId } });
      return;
    }
  }
  void router.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(scopeThreadRef(tab.environmentId, tab.threadId)),
  });
}

export function openCockpitWorkspace(router: AnyRouter, workspace: CockpitWorkspace) {
  const tab =
    workspace.tabs.find((candidate) => candidate.id === workspace.activeTabId) ?? workspace.tabs[0];
  if (tab) {
    openCockpitTab(router, workspace, tab);
    return;
  }
  readCockpitState().setActiveWorkspace(workspace.id);
}

export function notesForAgent(notes: string): string {
  return `Workspace notes (context from me; keep them in mind):\n\n${notes.trim()}\n`;
}

function withSharedNotes(workspace: CockpitWorkspace, prompt: string | undefined) {
  const current =
    readCockpitState().workspaces.find((candidate) => candidate.id === workspace.id) ?? workspace;
  if (!current.shareNotes || current.notes.trim() === "") return prompt;
  const notes = notesForAgent(current.notes);
  return prompt ? `${notes}\n---\n\n${prompt}` : `${notes}\n---\n\n`;
}

/** Opens a draft in the workspace's project and keeps it as a tab. */
export async function addAgentTab(
  router: AnyRouter,
  workspace: CockpitWorkspace,
  options?: { prompt?: string },
): Promise<boolean> {
  if (workspace.projectId === null) return false;
  const prompt = withSharedNotes(workspace, options?.prompt);
  const created = await createNewThreadHandler(router)(
    scopeProjectRef(workspace.environmentId, workspace.projectId),
    prompt === undefined ? undefined : { prompt },
  );
  if (created === null) return false;
  const current = readCockpitState().workspaces.find((candidate) => candidate.id === workspace.id);
  // The project keeps one unsent draft, so a second "new agent" reopens the same one.
  const existing = current?.tabs.find(
    (tab) =>
      tab.kind === "agent" &&
      (tab.draftId === created.draftId || tab.threadId === created.threadId),
  );
  if (existing) {
    readCockpitState().setActiveTab(workspace.id, existing.id);
    return true;
  }
  readCockpitState().addTab(workspace.id, {
    id: randomUUID(),
    kind: "agent",
    environmentId: workspace.environmentId,
    threadId: created.threadId,
    draftId: created.draftId,
  });
  return true;
}

export function addTerminalTab(
  router: AnyRouter,
  workspace: CockpitWorkspace,
  options?: { title?: string; startupCommand?: string; restore?: boolean; activate?: boolean },
) {
  const count = workspace.tabs.filter((tab) => tab.kind === "terminal").length;
  const tab: CockpitTab = {
    id: randomUUID(),
    kind: "terminal",
    terminalId: `term-${randomUUID().slice(0, 8)}`,
    title: options?.title ?? (count === 0 ? "Terminal" : `Terminal ${count + 1}`),
    ...(options?.startupCommand ? { startupCommand: options.startupCommand } : {}),
    ...(options?.restore && options.startupCommand
      ? { restoreCommand: options.startupCommand }
      : {}),
  };
  readCockpitState().addTab(workspace.id, tab, { activate: options?.activate ?? true });
  if (options?.activate !== false) openCockpitTab(router, workspace, tab);
  return tab;
}
