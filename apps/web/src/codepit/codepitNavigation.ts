import { scopeProjectRef, scopeThreadRef } from "@codepit/client-runtime/environment";
import { NEW_PLAN_PROMPT } from "@codepit/shared/planRun";
import type { AnyRouter } from "@tanstack/react-router";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { createNewThreadHandler } from "../hooks/useHandleNewThread";
import { randomUUID } from "../lib/utils";
import { readThreadShell } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  findAgentTab,
  readCodepitState,
  type CodepitAgentTab,
  type CodepitTab,
  type CodepitNotesScope,
  type CodepitWorkspace,
  type DatabaseView,
} from "./codepitStore";

function agentTabHasThread(tab: CodepitAgentTab): boolean {
  return readThreadShell(scopeThreadRef(tab.environmentId, tab.threadId)) !== null;
}

/** Shows a tab: agent tabs open their thread (or unsent draft), terminal tabs their own page. */
export function openCodepitTab(router: AnyRouter, workspace: CodepitWorkspace, tab: CodepitTab) {
  readCodepitState().setActiveTab(workspace.id, tab.id);
  if (tab.kind !== "agent") {
    void router.navigate({
      to: "/codepit/$workspaceId/$tabId",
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

export function openCodepitWorkspace(router: AnyRouter, workspace: CodepitWorkspace) {
  const tab =
    workspace.tabs.find((candidate) => candidate.id === workspace.activeTabId) ?? workspace.tabs[0];
  if (tab) {
    openCodepitTab(router, workspace, tab);
    return;
  }
  readCodepitState().setActiveWorkspace(workspace.id);
}

export function notesForAgent(notes: string, scope: CodepitNotesScope = "workspace"): string {
  const title = scope === "global" ? "Global notes" : "Workspace notes";
  return `${title} (context from me; keep them in mind):\n\n${notes.trim()}\n`;
}

function withSharedNotes(workspace: CodepitWorkspace, prompt: string | undefined) {
  const state = readCodepitState();
  const current = state.workspaces.find((candidate) => candidate.id === workspace.id) ?? workspace;
  const shared = [
    state.shareGlobalNotes && state.globalNotes.trim() !== ""
      ? notesForAgent(state.globalNotes, "global")
      : null,
    current.shareNotes && current.notes.trim() !== "" ? notesForAgent(current.notes) : null,
  ].filter((notes) => notes !== null);
  if (shared.length === 0) return prompt;
  const notes = shared.join("\n");
  return prompt ? `${notes}\n---\n\n${prompt}` : `${notes}\n---\n\n`;
}

/** Opens a draft in the workspace's project and keeps it as a tab. */
export async function addAgentTab(
  router: AnyRouter,
  workspace: CodepitWorkspace,
  options?: { prompt?: string },
): Promise<boolean> {
  if (workspace.projectId === null) return false;
  const prompt = withSharedNotes(workspace, options?.prompt);
  const created = await createNewThreadHandler(router)(
    scopeProjectRef(workspace.environmentId, workspace.projectId),
    prompt === undefined ? undefined : { prompt },
  );
  if (created === null) return false;
  // The project keeps one unsent draft, so a second "new agent" reopens the same one. It comes
  // along when it sits in another workspace: a chat in two of them has no workspace to open in.
  const existing = findAgentTab(readCodepitState().workspaces, created);
  if (existing) {
    if (existing.workspace.id !== workspace.id) {
      readCodepitState().moveTab(existing.tab.id, workspace.id);
    }
    readCodepitState().setActiveTab(workspace.id, existing.tab.id);
    return true;
  }
  readCodepitState().addTab(workspace.id, {
    id: randomUUID(),
    kind: "agent",
    environmentId: workspace.environmentId,
    threadId: created.threadId,
    draftId: created.draftId,
  });
  return true;
}

/** Opens a new agent asked to write a plan and stop, for the user to finish with what they want. */
export async function addPlanTab(router: AnyRouter, workspace: CodepitWorkspace) {
  if (!(await addAgentTab(router, workspace, { prompt: NEW_PLAN_PROMPT }))) return;
  const current = readCodepitState().workspaces.find((candidate) => candidate.id === workspace.id);
  const tab = current?.tabs.find((candidate) => candidate.id === current.activeTabId);
  if (tab?.kind !== "agent" || tab.draftId === null) return;
  // Plan mode proposes a plan in the chat and may not write files.
  useComposerDraftStore.getState().setInteractionMode(DraftId.make(tab.draftId), "default");
}

export function addTerminalTab(
  router: AnyRouter,
  workspace: CodepitWorkspace,
  options?: {
    title?: string;
    startupCommand?: string;
    restore?: boolean;
    activate?: boolean;
    cwd?: string;
  },
) {
  const count = workspace.tabs.filter((tab) => tab.kind === "terminal").length;
  const tab: CodepitTab = {
    id: randomUUID(),
    kind: "terminal",
    terminalId: `term-${randomUUID().slice(0, 8)}`,
    title: options?.title ?? (count === 0 ? "Terminal" : `Terminal ${count + 1}`),
    ...(options?.startupCommand ? { startupCommand: options.startupCommand } : {}),
    ...(options?.cwd ? { cwd: options.cwd } : {}),
    ...(options?.restore && options.startupCommand
      ? { restoreCommand: options.startupCommand }
      : {}),
  };
  readCodepitState().addTab(workspace.id, tab, { activate: options?.activate ?? true });
  if (options?.activate !== false) openCodepitTab(router, workspace, tab);
  return tab;
}

const sameView = (a: DatabaseView, b: DatabaseView) => {
  if (a.kind !== b.kind || a.kind === "query") return false;
  if ((a.kind === "table" || a.kind === "collection") && "name" in b) {
    return a.schema === b.schema && a.name === b.name;
  }
  return true;
};

/** Opens a view of a database, or goes to the tab that already shows it. */
export function openDatabaseTab(
  router: AnyRouter,
  workspace: CodepitWorkspace,
  input: {
    readonly connectionId: string;
    readonly title: string;
    readonly view: DatabaseView;
    readonly text?: string;
  },
) {
  const state = readCodepitState();
  const current = state.workspaces.find((candidate) => candidate.id === workspace.id) ?? workspace;
  const filtered = input.view.kind === "table" && input.view.filters !== undefined;
  const existing = filtered
    ? undefined
    : current.tabs.find(
        (tab) =>
          tab.kind === "database" &&
          tab.connectionId === input.connectionId &&
          sameView(tab.view, input.view) &&
          !(tab.view.kind === "table" && tab.view.filters !== undefined),
      );
  if (existing !== undefined) {
    openCodepitTab(router, current, existing);
    return;
  }
  const tab: CodepitTab = { id: randomUUID(), kind: "database", ...input };
  state.addTab(workspace.id, tab);
  openCodepitTab(router, current, tab);
}
