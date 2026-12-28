import { useMatches } from "@tanstack/react-router";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import {
  findAgentTab,
  useCodepitStore,
  type CodepitTab,
  type CodepitWorkspace,
} from "./codepitStore";

export interface RouteCodepitTab {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitTab;
}

/** The workspace tab the current page shows, or null when the page is no workspace's tab. */
export function useRouteCodepitTab(): RouteCodepitTab | null {
  const params = useMatches({
    select: (matches) => (matches.at(-1)?.params ?? {}) as Record<string, string | undefined>,
  });
  const workspaces = useCodepitStore((state) => state.workspaces);
  const draftThreadId = useComposerDraftStore((state) =>
    params.draftId ? (state.getDraftSession(DraftId.make(params.draftId))?.threadId ?? null) : null,
  );
  if (params.workspaceId && params.tabId) {
    // By the tab alone: one that moved keeps the address of the workspace it was opened in.
    for (const workspace of workspaces) {
      const tab = workspace.tabs.find((candidate) => candidate.id === params.tabId);
      if (tab) return { workspace, tab };
    }
    return null;
  }
  return findAgentTab(workspaces, {
    threadId: params.threadId ?? draftThreadId,
    draftId: params.draftId ?? null,
  });
}
