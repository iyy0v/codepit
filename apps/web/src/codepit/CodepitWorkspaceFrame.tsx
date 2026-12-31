import { XIcon } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { CodepitFrameContext } from "./codepitFrameContext";
import { readCodepitState, useCodepitStore } from "./codepitStore";
import type { RouteCodepitTab } from "./useRouteCodepitTab";
import { PaneResizeHandle } from "./PaneResizeHandle";
import { SharedFolderQuestion } from "./SharedFolderQuestion";
import { WorkspaceTabBar } from "./WorkspaceTabBar";
import { WorkspaceTerminalPane } from "./WorkspaceTerminalPane";

/** A workspace page: tab bar, the shown tab, and an optional terminal beside it. */
export function CodepitWorkspaceFrame(props: {
  readonly current: RouteCodepitTab;
  readonly children: ReactNode;
}) {
  const splitWidth = useCodepitStore((state) => state.splitWidth);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const { workspace, tab } = props.current;
  const splitTab = workspace.tabs.find(
    (candidate) => candidate.id === workspace.splitTabId && candidate.id !== tab.id,
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-codepit-frame="">
      <WorkspaceTabBar current={props.current} toolbarSlotRef={setToolbarSlot} />
      <div
        className="flex min-h-0 min-w-0 flex-1"
        data-codepit-frame-body=""
        style={
          {
            "--codepit-split-width": `${splitWidth}px`,
            // Title bar controls pinned to the right edge clear the panes beside the thread.
            "--codepit-frame-right": `${splitTab?.kind === "terminal" ? splitWidth : 0}px`,
          } as CSSProperties
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-codepit-main="">
          <CodepitFrameContext value={{ workspaceId: workspace.id, toolbarSlot }}>
            {props.children}
          </CodepitFrameContext>
        </div>
        {splitTab?.kind === "terminal" ? (
          <div
            className="relative flex min-h-0 w-(--codepit-split-width) shrink-0 flex-col border-l border-border"
            data-codepit-split=""
          >
            <PaneResizeHandle
              label="Resize split"
              readWidth={() => readCodepitState().splitWidth}
              onWidth={(next) => readCodepitState().setSplitWidth(next)}
              onReset={() => readCodepitState().setSplitWidth(560)}
            />
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-border px-2 text-xs text-muted-foreground">
              <span className="truncate">{splitTab.title}</span>
              <Button
                variant="ghost-muted"
                size="icon-micro"
                aria-label="Close split"
                onClick={() => readCodepitState().setSplitTab(workspace.id, null)}
              >
                <XIcon />
              </Button>
            </div>
            <WorkspaceTerminalPane workspace={workspace} tab={splitTab} autoFocus={false} />
          </div>
        ) : null}
      </div>
      <SharedFolderQuestion />
    </div>
  );
}
