import { scopeThreadRef } from "@codepit/client-runtime/environment";
import { useShallow } from "zustand/react/shallow";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { readThreadShell } from "../state/entities";
import { useAgentTabShell } from "./codepitStatus";
import type { CodepitTab, CodepitWorkspace } from "./codepitStore";

/** A branch checked out in a folder of its own, beside the workspace's main folder. */
export interface BranchFolder {
  readonly path: string;
  readonly branch: string | null;
}

/** The tab's own branch folder, or null when it works in the workspace's main folder. */
export function useTabBranchFolder(tab: CodepitTab | null): BranchFolder | null {
  const shell = useAgentTabShell(tab);
  const draft = useComposerDraftStore(
    useShallow((state) => {
      if (tab?.kind !== "agent" || tab.draftId === null) return null;
      const session = state.getDraftSession(DraftId.make(tab.draftId));
      return session === null ? null : { path: session.worktreePath, branch: session.branch };
    }),
  );
  if (tab?.kind === "terminal") {
    return tab.branch === undefined || tab.cwd === undefined
      ? null
      : { path: tab.cwd, branch: tab.branch };
  }
  const path = shell === null ? draft?.path : shell.worktreePath;
  return path ? { path, branch: (shell ?? draft)?.branch ?? null } : null;
}

/** Every branch folder the workspace's tabs work in, read once. */
export function readBranchFolders(workspace: CodepitWorkspace): ReadonlyArray<BranchFolder> {
  return workspace.tabs.flatMap((tab) => {
    if (tab.kind === "terminal") {
      return tab.branch !== undefined && tab.cwd !== undefined
        ? [{ path: tab.cwd, branch: tab.branch }]
        : [];
    }
    if (tab.kind !== "agent") return [];
    const shell = readThreadShell(scopeThreadRef(tab.environmentId, tab.threadId));
    return shell?.worktreePath ? [{ path: shell.worktreePath, branch: shell.branch }] : [];
  });
}

/** The workspace as the tab sees it: in the tab's own branch folder when it has one. */
export function inTabFolder<W extends CodepitWorkspace | null>(
  workspace: W,
  folder: BranchFolder | null,
): W {
  return workspace === null || folder === null ? workspace : { ...workspace, cwd: folder.path };
}
