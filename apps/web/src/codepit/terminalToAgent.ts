import { scopeThreadRef } from "@codepit/client-runtime/environment";
import type { MentionContextRecords } from "@codepit/contracts/composerContext";
import { useRouter, type AnyRouter } from "@tanstack/react-router";

import { toastManager } from "../components/ui/toast";
import { DraftId, useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import type { TerminalContextSelection } from "../lib/terminalContext";
import { readThreadShell } from "../state/entities";
import { addAgentTab, openCodepitTab } from "./codepitNavigation";
import {
  readCodepitState,
  useCodepitStore,
  type CodepitAgentTab,
  type CodepitWorkspace,
} from "./codepitStore";

function composerTarget(tab: CodepitAgentTab): ComposerThreadTarget {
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

/** The agent tab last looked at in each workspace. */
const lastAgent = new Map<string, string>();
useCodepitStore.subscribe(({ workspaces }) => {
  for (const { activeTabId, id, tabs } of workspaces) {
    const active = tabs.find((tab) => tab.id === activeTabId);
    if (active?.kind === "agent") lastAgent.set(id, active.id);
  }
});

const currentOf = (workspace: CodepitWorkspace) =>
  readCodepitState().workspaces.find((candidate) => candidate.id === workspace.id) ?? workspace;

function agentOf(workspace: CodepitWorkspace): CodepitAgentTab | undefined {
  const agents = currentOf(workspace).tabs.filter(
    (tab): tab is CodepitAgentTab => tab.kind === "agent",
  );
  return agents.find((tab) => tab.id === lastAgent.get(workspace.id)) ?? agents.at(-1);
}

/** The composer of the workspace's agent, made when there is none; null when it can't have one. */
async function workspaceAgentComposer(router: AnyRouter, workspace: CodepitWorkspace) {
  if (agentOf(workspace) === undefined) await addAgentTab(router, currentOf(workspace));
  const agent = agentOf(workspace);
  if (agent === undefined) return null;
  const shell = readThreadShell(scopeThreadRef(agent.environmentId, agent.threadId));
  return { target: composerTarget(agent), title: shell?.title ?? "the new agent" };
}

function openWorkspaceAgent(router: AnyRouter, workspace: CodepitWorkspace) {
  const agent = agentOf(workspace);
  if (agent !== undefined) openCodepitTab(router, currentOf(workspace), agent);
}

/** Puts something picked in a tool on the message of the workspace's agent, as a chip. */
export async function addToWorkspaceChat(
  router: AnyRouter,
  workspace: CodepitWorkspace,
  record: MentionContextRecords,
) {
  const composer = await workspaceAgentComposer(router, workspace);
  if (composer === null) {
    toastManager.add({
      type: "error",
      title: "This workspace has no agent",
      description: "Agents need a project. Make a workspace from one to use this.",
    });
    return;
  }
  useComposerDraftStore.getState().addEnvironmentContexts(composer.target, [record]);
  // More things are often picked one after another, so this stays where the user is.
  const id = toastManager.add({
    type: "success",
    title: `${record.label} added to ${composer.title}`,
    actionProps: {
      children: "Open chat",
      onClick: () => {
        toastManager.close(id);
        openWorkspaceAgent(router, workspace);
      },
    },
  });
}

/** Adds text to the composer of the workspace's agent (the last one used, or a new one) and opens it. */
export function sendToWorkspaceAgent(router: AnyRouter, workspace: CodepitWorkspace, text: string) {
  const current = currentOf(workspace);
  const target = agentOf(workspace);
  if (!target) {
    void addAgentTab(router, current, { prompt: text });
    return;
  }
  const store = useComposerDraftStore.getState();
  const composer = composerTarget(target);
  const existing = store.getComposerDraft(composer)?.prompt ?? "";
  store.setPrompt(composer, existing.trim() ? `${existing.trimEnd()}\n\n${text}` : text);
  if (current.splitTabId === null) openCodepitTab(router, current, target);
}

/** "Add to chat" in a workspace terminal: quotes the selection into the workspace's agent. */
export function useCodepitTerminalContext(workspace: CodepitWorkspace) {
  const router = useRouter();
  return (selection: TerminalContextSelection) =>
    sendToWorkspaceAgent(router, workspace, quoteSelection(selection));
}
