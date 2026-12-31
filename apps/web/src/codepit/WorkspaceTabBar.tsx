import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  BotIcon,
  Columns2Icon,
  DatabaseIcon,
  FolderGit2Icon,
  PlusIcon,
  SquareTerminalIcon,
  XIcon,
  ListTreeIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import {
  dragSource,
  DropLine,
  dropZone,
  useDropArea,
  useDropPlace,
  useIsDragged,
} from "./codepitDrag";
import { addAgentTab, addPlanTab, addTerminalTab, openCodepitTab } from "./codepitNavigation";
import { readCodepitState, type CodepitTab, type CodepitWorkspace } from "./codepitStore";
import { showContextMenu } from "./contextMenu";
import { InlineRename } from "./InlineRename";
import { canRenameTab, tabTitle, useRenameTab } from "./tabNames";
import { shellStatusPill, useAgentTabShell } from "./codepitStatus";
import { useTabBranchFolder } from "./tabFolder";
import type { RouteCodepitTab } from "./useRouteCodepitTab";

/** Keeps the tab in view, also when it grows or a side panel makes the bar narrower. */
const reveal = (node: HTMLElement | null) => {
  if (node === null) return;
  const show = () => node.scrollIntoView({ block: "nearest", inline: "nearest" });
  const stops = [node, node.parentElement].flatMap((each) =>
    each === null ? [] : [observeResize(each, show)],
  );
  return () => stops.forEach((stop) => stop());
};

function TabChip(props: {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitTab;
  readonly active: boolean;
  readonly split: boolean;
}) {
  const router = useRouter();
  const m = useMessages();
  const shell = useAgentTabShell(props.tab);
  const pill = props.tab.kind === "agent" ? shellStatusPill(shell) : null;
  const title = tabTitle(props.tab, shell);
  const branch = useTabBranchFolder(props.tab)?.branch ?? null;
  const renameTab = useRenameTab();
  const [renaming, setRenaming] = useState(false);
  const startRename = () => {
    if (canRenameTab(props.tab)) setRenaming(true);
  };
  const dragged = useIsDragged(props.tab.id);
  const dropPlace = useDropPlace("tab", props.tab.id);

  const close = () => {
    const { workspace, tab } = props;
    readCodepitState().removeTab(workspace.id, tab.id);
    if (!props.active) return;
    const next = readCodepitState().workspaces.find((candidate) => candidate.id === workspace.id);
    const nextTab = next?.tabs.find((candidate) => candidate.id === next.activeTabId);
    if (next && nextTab) openCodepitTab(router, next, nextTab);
    else void router.navigate({ to: "/" });
  };

  return (
    <div
      ref={props.active ? reveal : undefined}
      role="tab"
      aria-selected={props.active}
      tabIndex={0}
      {...dragSource("tab", props.tab.id, !renaming)}
      {...dropZone("tab", props.tab.id)}
      onClick={() => openCodepitTab(router, props.workspace, props.tab)}
      onAuxClick={(event) => {
        if (event.button === 1) close();
      }}
      onDoubleClick={startRename}
      onContextMenu={(event) => {
        void showContextMenu(event, [
          ...(canRenameTab(props.tab) ? [{ label: "Rename", run: startRename }] : []),
          { label: "Close tab", run: close },
        ]);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter") openCodepitTab(router, props.workspace, props.tab);
        if (event.key === "F2") startRename();
      }}
      title={[title, branch && `separate folder on ${branch}`, pill ? m(pill.label) : null]
        .filter(Boolean)
        .join(" · ")}
      className={cn(
        "group/tab relative flex h-7 max-w-64 min-w-24 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-transparent px-2 text-xs text-muted-foreground select-none hover:bg-accent hover:text-foreground",
        props.active && "border-border bg-background text-foreground shadow-xs",
        props.split && "border-dashed border-border text-foreground",
        dragged && "opacity-50",
      )}
    >
      <DropLine axis="x" place={dropPlace} />
      {props.tab.kind === "agent" ? (
        <BotIcon className="size-3.5 shrink-0" />
      ) : props.tab.kind === "database" ? (
        <DatabaseIcon className="size-3.5 shrink-0" />
      ) : (
        <SquareTerminalIcon className="size-3.5 shrink-0" />
      )}
      {renaming ? (
        <InlineRename
          className="text-xs"
          value={title}
          onDone={(next) => {
            setRenaming(false);
            if (next) void renameTab(props.workspace.id, props.tab, next);
          }}
        />
      ) : (
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {title}
        </span>
      )}
      {branch === null || renaming ? null : (
        <span
          data-codepit-tab-branch=""
          className="inline-flex max-w-24 shrink-0 items-center gap-0.5 text-2xs text-info-foreground"
          dir="ltr"
        >
          <FolderGit2Icon className="size-3 shrink-0" />
          <span className="truncate">{branch}</span>
        </span>
      )}
      {pill ? <span className={cn("size-1.5 shrink-0 rounded-full", pill.dotClass)} /> : null}
      <button
        type="button"
        aria-label="Close tab"
        className="flex size-4 shrink-0 items-center justify-center rounded-sm opacity-0 group-hover/tab:opacity-100 hover:bg-muted aria-selected:opacity-100"
        onClick={(event) => {
          event.stopPropagation();
          close();
        }}
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}

export function WorkspaceTabBar(props: {
  readonly current: RouteCodepitTab;
  readonly toolbarSlotRef: (node: HTMLDivElement | null) => void;
}) {
  const router = useRouter();
  const { workspace } = props.current;
  const folder = useTabBranchFolder(props.current.tab);
  const dropArea = useDropArea("x", props.current.tab.id);
  // A split shows a terminal beside the current tab.
  const splitCandidate = workspace.tabs.find(
    (tab) => tab.kind === "terminal" && tab.id !== props.current.tab.id,
  );

  return (
    <div
      role="tablist"
      aria-label={`${workspace.name} tabs`}
      data-codepit-tabbar=""
      className={cn(
        "flex h-10 shrink-0 items-center gap-1 border-b border-border bg-sidebar/60 px-2",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
      )}
    >
      <span
        className="mr-1 max-w-40 shrink-0 truncate text-xs font-semibold text-foreground"
        dir="auto"
        title={workspace.cwd}
      >
        {workspace.name}
      </span>
      <div
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        {...dropArea}
      >
        {workspace.tabs.map((tab) => (
          <TabChip
            key={tab.id}
            workspace={workspace}
            tab={tab}
            active={tab.id === props.current.tab.id}
            split={tab.id === workspace.splitTabId}
          />
        ))}
        <Menu>
          <MenuTrigger
            render={<Button variant="ghost-muted" size="icon-xs" aria-label="New tab" />}
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuItem
              disabled={workspace.projectId === null}
              onClick={() => void addAgentTab(router, workspace)}
            >
              <BotIcon /> Agent
            </MenuItem>
            <MenuItem
              disabled={workspace.projectId === null}
              onClick={() => void addPlanTab(router, workspace)}
            >
              <ListTreeIcon /> Plan
            </MenuItem>
            <MenuItem onClick={() => addTerminalTab(router, workspace)}>
              <SquareTerminalIcon /> Terminal
            </MenuItem>
            {folder?.branch ? (
              <MenuItem
                onClick={() =>
                  addTerminalTab(router, workspace, {
                    cwd: folder.path,
                    ...(folder.branch === null ? {} : { branch: folder.branch }),
                  })
                }
              >
                <SquareTerminalIcon />
                <span className="max-w-56 truncate">Terminal on {folder.branch}</span>
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <div ref={props.toolbarSlotRef} className="flex items-center" />
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={workspace.splitTabId ? "Close split" : "Split view"}
          title={workspace.splitTabId ? "Close split" : "Show another tab beside this one"}
          aria-pressed={workspace.splitTabId !== null}
          disabled={!workspace.splitTabId && !splitCandidate}
          onClick={() =>
            readCodepitState().setSplitTab(
              workspace.id,
              workspace.splitTabId ? null : (splitCandidate?.id ?? null),
            )
          }
        >
          <Columns2Icon />
        </Button>
      </div>
    </div>
  );
}
