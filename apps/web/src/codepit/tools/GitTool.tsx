import { scopeThreadRef } from "@codepit/client-runtime/environment";

import { useRightPanelStore } from "../../rightPanelStore";
import type { CodepitTab, CodepitWorkspace } from "../codepitStore";
import { readBranchFolders, type BranchFolder } from "../tabFolder";
import { GitFolderPanel } from "../git/GitFolderPanel";

const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

/** A home folder (or the root) is rarely a repository; offering to init Git there is a trap. */
const isHomeOrRoot = (path: string) =>
  /^\/(?:(?:home|Users)\/[^/]+|root)?\/?$/.test(path) || /^[A-Za-z]:\\Users\\[^\\]+\\?$/.test(path);

/**
 * Git for the shown tab's own branch folder, or for every folder the workspace works in: its
 * main one, and any terminal's that differs.
 */
export function GitTool(props: {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitTab | null;
  readonly folder: BranchFolder | null;
}) {
  const { workspace, tab, folder } = props;
  const main = folder?.path ?? workspace.cwd;
  const branchFolders = new Set(readBranchFolders(workspace).map(({ path }) => path));
  const folders =
    folder !== null
      ? [folder.path]
      : [
          ...new Set([
            workspace.cwd,
            ...workspace.tabs.flatMap((candidate) =>
              candidate.kind === "terminal" &&
              candidate.cwd &&
              !branchFolders.has(candidate.cwd) &&
              !isHomeOrRoot(candidate.cwd)
                ? [candidate.cwd]
                : [],
            ),
          ]),
        ];
  const agentTab =
    (tab?.kind === "agent" ? tab : null) ??
    workspace.tabs.find((candidate) => candidate.kind === "agent") ??
    null;
  const threadRef =
    agentTab?.kind === "agent" && agentTab.environmentId === workspace.environmentId
      ? scopeThreadRef(agentTab.environmentId, agentTab.threadId)
      : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-2">
      {folders.map((cwd, index) => (
        <GitFolderPanel
          key={`${workspace.environmentId}:${cwd}`}
          environmentId={workspace.environmentId}
          cwd={cwd}
          heading={folders.length > 1 ? baseName(cwd) : null}
          historyOpen={index === 0}
          control={{
            target: { key: `${workspace.id}:${cwd}`, cwd, name: baseName(cwd) },
            threadRef,
            ...(workspace.projectId ? { owner: { projectId: workspace.projectId } } : {}),
            ...(threadRef && cwd === main
              ? {
                  onOpenChanges: () => {
                    const panels = useRightPanelStore.getState();
                    panels.open(threadRef, "diff");
                    panels.show(threadRef);
                  },
                }
              : {}),
          }}
        />
      ))}
    </div>
  );
}
