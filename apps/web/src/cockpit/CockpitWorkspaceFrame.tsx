import { XIcon } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { CockpitFrameContext } from "./cockpitFrameContext";
import { readCockpitState, useCockpitStore } from "./cockpitStore";
import type { RouteCockpitTab } from "./useRouteCockpitTab";
import { PaneResizeHandle } from "./PaneResizeHandle";
import { WorkspaceTabBar } from "./WorkspaceTabBar";
import { WorkspaceTerminalPane } from "./WorkspaceTerminalPane";

/** A workspace page: tab bar, the shown tab, and an optional terminal beside it. */
export function CockpitWorkspaceFrame(props: {
  readonly current: RouteCockpitTab;
  readonly children: ReactNode;
}) {
  const splitWidth = useCockpitStore((state) => state.splitWidth);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const { workspace, tab } = props.current;
  const splitTab = workspace.tabs.find(
    (candidate) => candidate.id === workspace.splitTabId && candidate.id !== tab.id,
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-cockpit-frame="">
      <WorkspaceTabBar current={props.current} toolbarSlotRef={setToolbarSlot} />
      <div
        className="flex min-h-0 min-w-0 flex-1"
        data-cockpit-frame-body=""
        style={
          {
            "--cockpit-split-width": `${splitWidth}px`,
            // Title bar controls pinned to the right edge clear the panes beside the thread.
            "--cockpit-frame-right": `${splitTab?.kind === "terminal" ? splitWidth : 0}px`,
          } as CSSProperties
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-cockpit-main="">
          <CockpitFrameContext value={{ toolbarSlot }}>{props.children}</CockpitFrameContext>
        </div>
        {splitTab?.kind === "terminal" ? (
          <div
            className="relative flex min-h-0 w-(--cockpit-split-width) shrink-0 flex-col border-l border-border"
            data-cockpit-split=""
          >
            <PaneResizeHandle
              label="Resize split"
              readWidth={() => readCockpitState().splitWidth}
              onWidth={(next) => readCockpitState().setSplitWidth(next)}
              onReset={() => readCockpitState().setSplitWidth(560)}
            />
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-border px-2 text-xs text-muted-foreground">
              <span className="truncate">{splitTab.title}</span>
              <Button
                variant="ghost-muted"
                size="icon-micro"
                aria-label="Close split"
                onClick={() => readCockpitState().setSplitTab(workspace.id, null)}
              >
                <XIcon />
              </Button>
            </div>
            <WorkspaceTerminalPane workspace={workspace} tab={splitTab} autoFocus={false} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
