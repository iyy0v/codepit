import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  BotIcon,
  Columns2Icon,
  DatabaseIcon,
  PlusIcon,
  SquareTerminalIcon,
  XIcon,
  ListTreeIcon,
} from "lucide-react";
import { useState, type DragEvent } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { addAgentTab, addPlanTab, addTerminalTab, openCodepitTab } from "./codepitNavigation";
import { readCodepitState, type CodepitTab, type CodepitWorkspace } from "./codepitStore";
import { shellStatusPill, useAgentTabShell } from "./codepitStatus";
import type { RouteCodepitTab } from "./useRouteCodepitTab";

function TabChip(props: {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitTab;
  readonly index: number;
  readonly active: boolean;
  readonly split: boolean;
}) {
  const router = useRouter();
  const m = useMessages();
  const shell = useAgentTabShell(props.tab);
  const pill = props.tab.kind === "agent" ? shellStatusPill(shell) : null;
  const title = props.tab.kind === "agent" ? (shell?.title ?? "New agent") : props.tab.title;
  const [renaming, setRenaming] = useState(false);

  const close = () => {
    const { workspace, tab } = props;
    readCodepitState().removeTab(workspace.id, tab.id);
    if (!props.active) return;
    const next = readCodepitState().workspaces.find((candidate) => candidate.id === workspace.id);
    const nextTab = next?.tabs.find((candidate) => candidate.id === next.activeTabId);
    if (next && nextTab) openCodepitTab(router, next, nextTab);
    else void router.navigate({ to: "/" });
  };

  const onDrop = (event: DragEvent) => {
    const tabId = event.dataTransfer.getData("application/x-codepit-tab");
    if (!tabId || tabId === props.tab.id) return;
    event.preventDefault();
    readCodepitState().moveTab(props.workspace.id, tabId, props.index);
  };

  return (
    <div
      role="tab"
      aria-selected={props.active}
      tabIndex={0}
      draggable={!renaming}
      onDragStart={(event) => {
        event.dataTransfer.setData("application/x-codepit-tab", props.tab.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
      onClick={() => openCodepitTab(router, props.workspace, props.tab)}
      onAuxClick={(event) => {
        if (event.button === 1) close();
      }}
      onDoubleClick={() => props.tab.kind !== "agent" && setRenaming(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") openCodepitTab(router, props.workspace, props.tab);
      }}
      title={pill ? `${title} · ${m(pill.label)}` : title}
      className={cn(
        "group/tab flex h-7 max-w-52 min-w-24 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-transparent px-2 text-xs text-muted-foreground select-none hover:bg-accent hover:text-foreground",
        props.active && "border-border bg-background text-foreground shadow-xs",
        props.split && "border-dashed border-border text-foreground",
      )}
    >
      {props.tab.kind === "agent" ? (
        <BotIcon className="size-3.5 shrink-0" />
      ) : props.tab.kind === "database" ? (
        <DatabaseIcon className="size-3.5 shrink-0" />
      ) : (
        <SquareTerminalIcon className="size-3.5 shrink-0" />
      )}
      {renaming && props.tab.kind !== "agent" ? (
        <input
          autoFocus
          defaultValue={props.tab.title}
          className="min-w-0 flex-1 rounded-sm bg-background px-1 outline-1 outline-ring"
          onClick={(event) => event.stopPropagation()}
          onBlur={(event) => {
            setRenaming(false);
            const next = event.target.value.trim();
            if (next)
              readCodepitState().updateTab(props.workspace.id, props.tab.id, { title: next });
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
          }}
        />
      ) : (
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {title}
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
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {workspace.tabs.map((tab, index) => (
          <TabChip
            key={tab.id}
            workspace={workspace}
            tab={tab}
            index={index}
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
