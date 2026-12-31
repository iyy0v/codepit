import { scopeThreadRef } from "@codepit/client-runtime/environment";
import { thrownErrorMessage } from "@codepit/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@codepit/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@codepit/client-runtime/state/models";
import { AuthOrchestrationOperateScope } from "@codepit/contracts/auth";
import { useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { readThreadShell } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { findAgentTab, readCodepitState, type CodepitTab } from "./codepitStore";

export function tabTitle(tab: CodepitTab, shell: EnvironmentThreadShell | null | undefined) {
  return tab.kind === "agent" ? (shell?.title ?? tab.title ?? "New agent") : tab.title;
}

/** The name given to an agent tab before its first message, which the new thread keeps. */
export function namedDraftTitle(draftId: string | null): string | null {
  if (draftId === null) return null;
  return findAgentTab(readCodepitState().workspaces, { draftId })?.tab.title ?? null;
}

/** False for a chat that can't be reached or that this device may only read. */
export function canRenameTab(tab: CodepitTab): boolean {
  if (tab.kind !== "agent") return true;
  if (readThreadShell(scopeThreadRef(tab.environmentId, tab.threadId)) !== null) {
    return readEnvironmentScope(tab.environmentId, AuthOrchestrationOperateScope);
  }
  return (
    tab.draftId !== null &&
    useComposerDraftStore.getState().getDraftSession(DraftId.make(tab.draftId)) !== null
  );
}

/** An agent tab is named after its thread, so renaming it renames the thread everywhere. */
export function useRenameTab() {
  const m = useMessages();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  return async (workspaceId: string, tab: CodepitTab, title: string) => {
    if (!canRenameTab(tab)) return;
    if (
      tab.kind !== "agent" ||
      readThreadShell(scopeThreadRef(tab.environmentId, tab.threadId)) === null
    ) {
      readCodepitState().updateTab(workspaceId, tab.id, { title });
      return;
    }
    const result = await updateThreadMetadata({
      environmentId: tab.environmentId,
      input: { threadId: tab.threadId, title },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: "Could not rename the tab",
        description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? "Try again.",
      });
    }
  };
}
