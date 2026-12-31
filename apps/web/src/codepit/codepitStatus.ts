import { scopeThreadRef } from "@codepit/client-runtime/environment";
import type { EnvironmentThreadShell } from "@codepit/client-runtime/state/models";

import { resolveThreadStatusPill, type ThreadStatusPill } from "../components/Sidebar.logic";
import { useQuietThreadShell, useQuietThreadShells } from "../state/entities";
import type { CodepitTab, CodepitWorkspace } from "./codepitStore";

/** Higher needs the user sooner; the attention queue and workspace dots sort by it. */
export type CodepitUrgency = 0 | 1 | 2 | 3;

export function shellStatusPill(shell: EnvironmentThreadShell | null): ThreadStatusPill | null {
  if (shell === null) return null;
  return resolveThreadStatusPill({ thread: shell });
}

export function shellUrgency(shell: EnvironmentThreadShell | null): CodepitUrgency {
  if (shell === null) return 0;
  if (shell.hasPendingApprovals || shell.hasPendingUserInput) return 3;
  const status = shell.runtime?.status ?? "idle";
  if (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  ) {
    return 1;
  }
  const pill = shellStatusPill(shell);
  // Finished with results the user has not looked at yet.
  return pill === null ? 0 : 2;
}

export function useAgentTabShell(tab: CodepitTab | null): EnvironmentThreadShell | null {
  return useQuietThreadShell(
    tab?.kind === "agent" ? scopeThreadRef(tab.environmentId, tab.threadId) : null,
  );
}

/** Every agent tab with its shell, across workspaces, most urgent first. */
export function useCodepitAttention(workspaces: ReadonlyArray<CodepitWorkspace>) {
  const shells = useQuietThreadShells();
  const byKey = new Map(shells.map((shell) => [`${shell.environmentId}:${shell.id}`, shell]));
  const entries = workspaces.flatMap((workspace) =>
    workspace.tabs.flatMap((tab) => {
      if (tab.kind !== "agent") return [];
      const shell = byKey.get(`${tab.environmentId}:${tab.threadId}`) ?? null;
      return [{ workspace, tab, shell, urgency: shellUrgency(shell) }];
    }),
  );
  return entries.toSorted((a, b) => b.urgency - a.urgency);
}
