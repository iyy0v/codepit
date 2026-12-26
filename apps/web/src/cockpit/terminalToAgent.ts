import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useRouter, type AnyRouter } from "@tanstack/react-router";

import { DraftId, useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import type { TerminalContextSelection } from "../lib/terminalContext";
import { readThreadShell } from "../state/entities";
import { addAgentTab, openCockpitTab } from "./cockpitNavigation";
import { readCockpitState, type CockpitAgentTab, type CockpitWorkspace } from "./cockpitStore";

function composerTarget(tab: CockpitAgentTab): ComposerThreadTarget {
  const ref = scopeThreadRef(tab.environmentId, tab.threadId);
  if (readThreadShell(ref) === null && tab.draftId !== null) return DraftId.make(tab.draftId);
  return ref;
}

function quoteSelection(selection: TerminalContextSelection): string {
  const lines =
    selection.lineStart === selection.lineEnd
      ? `line ${selection.lineStart}`
      : `lines ${selection.lineStart}-${selection.lineEnd}`;
  return `From terminal "${selection.terminalLabel}" (${lines}):\n\n\`\`\`\n${selection.text.trimEnd()}\n\`\`\`\n`;
}

/** Adds text to the composer of the workspace's agent (the last one used, or a new one) and opens it. */
export function sendToWorkspaceAgent(router: AnyRouter, workspace: CockpitWorkspace, text: string) {
  const current =
    readCockpitState().workspaces.find((candidate) => candidate.id === workspace.id) ?? workspace;
  const agents = current.tabs.filter((tab): tab is CockpitAgentTab => tab.kind === "agent");
  const target = agents.at(-1);
  if (!target) {
    void addAgentTab(router, current, { prompt: text });
    return;
  }
  const store = useComposerDraftStore.getState();
  const composer = composerTarget(target);
  const existing = store.getComposerDraft(composer)?.prompt ?? "";
  store.setPrompt(composer, existing.trim() ? `${existing.trimEnd()}\n\n${text}` : text);
  if (current.splitTabId === null) openCockpitTab(router, current, target);
}

/** "Add to chat" in a workspace terminal: quotes the selection into the workspace's agent. */
export function useCockpitTerminalContext(workspace: CockpitWorkspace) {
  const router = useRouter();
  return (selection: TerminalContextSelection) =>
    sendToWorkspaceAgent(router, workspace, quoteSelection(selection));
}
