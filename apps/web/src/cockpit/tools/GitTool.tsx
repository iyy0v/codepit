import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import { GitActionsControl } from "../../components/GitActionsControl";
import { useRightPanelStore } from "../../rightPanelStore";
import type { CockpitTab, CockpitWorkspace } from "../cockpitStore";

const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

/** A home folder (or the root) is rarely a repository; offering to init Git there is a trap. */
const isHomeOrRoot = (path: string) =>
  /^\/(?:(?:home|Users)\/[^/]+|root)?\/?$/.test(path) || /^[A-Za-z]:\\Users\\[^\\]+\\?$/.test(path);

/** Git for every folder the workspace works in: its own, and any terminal's that differs. */
export function GitTool(props: {
  readonly workspace: CockpitWorkspace;
  readonly tab: CockpitTab | null;
}) {
  const { workspace, tab } = props;
  const folders = [
    ...new Set([
      workspace.cwd,
      ...workspace.tabs.flatMap((candidate) =>
        candidate.kind === "terminal" && candidate.cwd && !isHomeOrRoot(candidate.cwd)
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
    agentTab?.kind === "agent" ? scopeThreadRef(agentTab.environmentId, agentTab.threadId) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-2">
      {folders.map((cwd) => (
        <section key={cwd} className="flex flex-col gap-2">
          {folders.length > 1 ? (
            <h3 className="truncate text-xs font-medium text-muted-foreground" title={cwd}>
              {baseName(cwd)}
            </h3>
          ) : null}
          <GitActionsControl
            target={{ key: `${workspace.id}:${cwd}`, cwd, name: baseName(cwd) }}
            threadRef={threadRef}
            {...(workspace.projectId ? { owner: { projectId: workspace.projectId } } : {})}
            showActions
            showChanges
            {...(threadRef && cwd === workspace.cwd
              ? {
                  onOpenChanges: () => {
                    const panels = useRightPanelStore.getState();
                    panels.open(threadRef, "diff");
                    panels.show(threadRef);
                  },
                }
              : {})}
          />
        </section>
      ))}
    </div>
  );
}
