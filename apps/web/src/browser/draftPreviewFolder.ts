import { scopeProjectRef } from "@codepit/client-runtime/environment";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import type { PreviewOpenInput } from "@codepit/contracts/preview";

import { useComposerDraftStore } from "~/composerDraftStore";
import { readProject } from "~/state/entities";

/** Codepit: tells the server which project's VPN a draft's preview uses; it knows stored threads. */
export function draftPreviewFolder(
  threadRef: ScopedThreadRef,
): Pick<PreviewOpenInput, "draftFolder"> {
  const draft = useComposerDraftStore.getState().getDraftThreadByRef(threadRef);
  if (draft === null) return {};
  const project = readProject(scopeProjectRef(draft.environmentId, draft.projectId));
  const draftFolder = draft.worktreePath ?? project?.workspaceRoot;
  return draftFolder === undefined ? {} : { draftFolder };
}
