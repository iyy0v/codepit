import { scopeProjectRef, scopeThreadRef } from "@codepit/client-runtime/environment";
import { NEW_PLAN_PROMPT } from "@codepit/shared/planRun";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import type { AnyRouter } from "@tanstack/react-router";

import { hasPendingKeys } from "../components/chat/pendingKeys";
import { countPreparingComposerImages } from "../components/chat/preparingComposerImages";
import { composerDraftHasUserContent, DraftId, useComposerDraftStore } from "../composerDraftStore";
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

/** A chat written in but not sent is listed nowhere, so its tab is the only way back to it. */
function hasUnsentContent({ draftId }: CodepitAgentTab) {
  if (draftId === null) return false;
  const id = DraftId.make(draftId);
  const { getComposerDraft, getDraftSession } = useComposerDraftStore.getState();
  return (
    getDraftSession(id) !== null &&
    (hasPendingKeys(id) ||
      countPreparingComposerImages(id) > 0 ||
      composerDraftHasUserContent(getComposerDraft(id)))
  );
}

/**
 * Shows another chat in an agent's tab, or goes to the tab that already has it. A tab with an
 * unsent message keeps it, and the chat gets a tab of its own.
 */
export function openSessionInTab(
  router: AnyRouter,
  current: { readonly workspace: CodepitWorkspace; readonly tab: CodepitAgentTab },
  threadRef: ScopedThreadRef,
) {
  const open = findAgentTab(readCodepitState().workspaces, { threadId: threadRef.threadId });
  if (open !== null) {
    openCodepitTab(router, open.workspace, open.tab);
    return;
  }
  const session = { ...threadRef, draftId: null, title: undefined };
  if (hasUnsentContent(current.tab)) {
    const tab: CodepitAgentTab = { id: randomUUID(), kind: "agent", ...session };
    readCodepitState().addTab(current.workspace.id, tab);
    openCodepitTab(router, current.workspace, tab);
    return;
  }
  readCodepitState().updateTab(current.workspace.id, current.tab.id, session);
  openCodepitTab(router, current.workspace, { ...current.tab, ...session });
}

/** Opens a draft in the workspace's project and keeps it as a tab. */
export async function addAgentTab(
  router: AnyRouter,
  workspace: CodepitWorkspace,
  options?: {
    prompt?: string;
    /** An agent tab that shows the new chat, in place of a tab of its own. */
    replaceTabId?: string;
  },
): Promise<boolean> {
  if (workspace.projectId === null) return false;
  const prompt = withSharedNotes(workspace, options?.prompt);
  // A new session in a tab goes on with the tab's branch.
  const replaced = workspace.tabs.find((tab) => tab.id === options?.replaceTabId);
  const shell =
    replaced?.kind === "agent"
      ? readThreadShell(scopeThreadRef(replaced.environmentId, replaced.threadId))
      : null;
  const created = await createNewThreadHandler(router)(
    scopeProjectRef(workspace.environmentId, workspace.projectId),
    {
      ...(prompt === undefined ? {} : { prompt }),
      ...(shell?.worktreePath
        ? { branch: shell.branch, worktreePath: shell.worktreePath, envMode: "worktree" as const }
        : {}),
    },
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
  const chat = {
    environmentId: workspace.environmentId,
    threadId: created.threadId,
    draftId: created.draftId,
  };
  if (options?.replaceTabId !== undefined) {
    readCodepitState().updateTab(workspace.id, options.replaceTabId, { ...chat, title: undefined });
    return true;
  }
  readCodepitState().addTab(workspace.id, { id: randomUUID(), kind: "agent", ...chat });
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
    /** The branch `cwd` is the own folder of. */
    branch?: string;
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
    ...(options?.branch ? { branch: options.branch } : {}),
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
