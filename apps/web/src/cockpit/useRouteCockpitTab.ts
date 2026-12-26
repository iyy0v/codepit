import { useMatches } from "@tanstack/react-router";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import {
  findAgentTab,
  useCockpitStore,
  type CockpitTab,
  type CockpitWorkspace,
} from "./cockpitStore";

export interface RouteCockpitTab {
  readonly workspace: CockpitWorkspace;
  readonly tab: CockpitTab;
}

/** The workspace tab the current page shows, or null when the page is no workspace's tab. */
export function useRouteCockpitTab(): RouteCockpitTab | null {
  const params = useMatches({
    select: (matches) => (matches.at(-1)?.params ?? {}) as Record<string, string | undefined>,
  });
  const workspaces = useCockpitStore((state) => state.workspaces);
  const draftThreadId = useComposerDraftStore((state) =>
    params.draftId ? (state.getDraftSession(DraftId.make(params.draftId))?.threadId ?? null) : null,
  );
  if (params.workspaceId && params.tabId) {
    const workspace = workspaces.find((candidate) => candidate.id === params.workspaceId);
    const tab = workspace?.tabs.find((candidate) => candidate.id === params.tabId);
    return workspace && tab ? { workspace, tab } : null;
  }
  return findAgentTab(workspaces, {
    threadId: params.threadId ?? draftThreadId,
    draftId: params.draftId ?? null,
  });
}
