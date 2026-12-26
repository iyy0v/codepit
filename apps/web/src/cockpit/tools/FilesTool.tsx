import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { lazy, Suspense, useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { usePreferredEditor } from "../../editorPreferences";
import { useRightPanelStore } from "../../rightPanelStore";
import { readProjects, readThreadShell, useServerConfigs } from "../../state/entities";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import type { CockpitTab, CockpitWorkspace } from "../cockpitStore";

const FileBrowserPanel = lazy(() => import("../../components/files/FileBrowserPanel"));

const joinPath = (root: string, relative: string) =>
  `${root.replace(/\/+$/, "")}/${relative.replace(/^\/+/, "")}`;

/** The agent tab's own project folder, when the shown tab is an agent. */
function agentRoot(tab: CockpitTab | null): string | null {
  if (tab?.kind !== "agent") return null;
  const shell = readThreadShell(scopeThreadRef(tab.environmentId, tab.threadId));
  if (shell === null) return null;
  const project = readProjects().find(
    (candidate) =>
      candidate.environmentId === tab.environmentId && candidate.id === shell.projectId,
  );
  return shell.worktreePath ?? project?.workspaceRoot ?? null;
}

export function FilesTool(props: {
  readonly workspace: CockpitWorkspace;
  readonly tab: CockpitTab | null;
}) {
  const { workspace, tab } = props;
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const editors = useServerConfigs().get(workspace.environmentId)?.availableEditors ?? [];
  const [preferredEditor] = usePreferredEditor(editors);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, "open in editor");

  const openFile = (relativePath: string) => {
    setSelectedPath(relativePath);
    // An agent working in this folder shows the file in its own viewer, beside the chat.
    if (tab?.kind === "agent" && agentRoot(tab) === workspace.cwd) {
      const ref = scopeThreadRef(tab.environmentId, tab.threadId);
      useRightPanelStore.getState().openFile(ref, relativePath);
      return;
    }
    if (!preferredEditor) {
      toastManager.add({
        type: "info",
        title: "No editor to open the file in",
        description: "Install an editor T3 Code knows, such as VS Code, Cursor or Zed.",
      });
      return;
    }
    void openInEditor({
      environmentId: workspace.environmentId,
      input: { cwd: joinPath(workspace.cwd, relativePath), editor: preferredEditor, position: {} },
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense
        fallback={<p className="px-3 py-2 text-xs text-muted-foreground">Loading files…</p>}
      >
        <FileBrowserPanel
          key={`${workspace.environmentId}:${workspace.cwd}`}
          environmentId={workspace.environmentId}
          cwd={workspace.cwd}
          projectName={workspace.name}
          selectedPath={selectedPath}
          selectedPathRevealId={0}
          onOpenFile={openFile}
          workspaceMutationId={null}
        />
      </Suspense>
    </div>
  );
}
