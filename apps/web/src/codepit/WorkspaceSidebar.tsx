import { useRouter } from "@tanstack/react-router";
import { resolveThreadActivityTimestamp } from "@codepit/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@codepit/client-runtime/state/models";
import { useMessages } from "gt-react";
import {
  ArchiveIcon,
  BotIcon,
  DownloadIcon,
  FolderGit2Icon,
  FolderPlusIcon,
  MoreHorizontalIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  SquarePenIcon,
  DatabaseIcon,
  SquareTerminalIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
  ListTreeIcon,
} from "lucide-react";
import { useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { ThreadHoverCard, ThreadHoverCardTrigger } from "../components/ThreadHoverCard";
import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { SidebarHeaderIconButton } from "../components/sidebar/SidebarThreadHeader";
import { RelativeTimeLabel } from "../components/sidebar/SidebarThreadRow";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { ProjectMonogram } from "../components/ProjectMonogram";
import { SidebarContent, SidebarGroup, SidebarInput, useSidebar } from "../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { deriveProjectIdentity } from "../projectIdentity";
import { CodepitLogo } from "./CodepitBrand";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import type { ThreadStatusPill } from "../components/Sidebar.logic";
import {
  DROP_INTO,
  dragSource,
  DropLine,
  dropZone,
  useDropArea,
  useDropPlace,
  useIsDragged,
} from "./codepitDrag";
import {
  addAgentTab,
  addPlanTab,
  addTerminalTab,
  openCodepitTab,
  openCodepitWorkspace,
} from "./codepitNavigation";
import { shellStatusPill, shellUrgency, useCodepitAttention } from "./codepitStatus";
import {
  readCodepitState,
  useCodepitStore,
  type CodepitTab,
  type CodepitTopic,
  type CodepitWorkspace,
} from "./codepitStore";
import { sidebarRows } from "./codepitMoves";
import { showContextMenu } from "./contextMenu";
import { InlineRename } from "./InlineRename";
import { useTabBranchFolder } from "./tabFolder";
import { canRenameTab, tabTitle, useRenameTab } from "./tabNames";
import { NewWorkspaceDialog } from "./NewWorkspaceDialog";
import { jumpToNextAttention, useCodepitShortcuts } from "./useCodepitShortcuts";
import { runHerdrImport, useHerdrAutoImport } from "./useHerdrImport";
import { useRouteCodepitTab } from "./useRouteCodepitTab";

/** Row surfaces match the thread sidebar's cards (see SidebarThreadRow). */
const ROW_SURFACE =
  "group/sidebar-row relative w-full cursor-pointer overflow-hidden rounded-md text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const ROW_ACTIVE =
  "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70";
const ROW_IDLE = "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover";
const ROW_ACTION =
  "inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-1.5 text-xs text-muted-foreground hover:text-foreground";
const EMPTY_ACTION =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground";
/** Hover swaps the status label for the row's controls, as thread cards swap in Settle. */
const SLOT_LABEL =
  "flex items-center self-center tabular-nums text-secondary-label group-has-[:focus-visible]/sidebar-status-slot:absolute group-has-[:focus-visible]/sidebar-status-slot:right-0 group-has-[:focus-visible]/sidebar-status-slot:opacity-0 group-any-hover/sidebar-row:absolute group-any-hover/sidebar-row:right-0 group-any-hover/sidebar-row:opacity-0";
const SLOT_CONTROLS =
  "pointer-events-none absolute inset-y-0 right-0 flex items-stretch opacity-0 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:static has-[:focus-visible]:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:static group-any-hover/sidebar-row:opacity-100";

/** One tab under its workspace: the trunk line, its branch, and an elbow on the last. */
const TREE_BRANCH =
  "relative list-none py-0.5 ps-2 before:absolute before:start-0 before:top-0 before:h-full before:w-px before:bg-muted-foreground/45 after:absolute after:start-0 after:top-1/2 after:h-px after:w-2 after:bg-muted-foreground/45 last:before:h-1/2 last:before:w-2 last:before:rounded-es-md last:before:border-s last:before:border-b last:before:border-muted-foreground/45 last:before:bg-transparent last:after:hidden";

type Project = ReturnType<typeof useProjects>[number];

interface WorkspaceSummary {
  readonly workspace: CodepitWorkspace;
  readonly project: Project | null;
  readonly shellByTabId: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly pill: ThreadStatusPill | null;
  readonly activityAt: string;
  readonly agents: number;
  readonly terminals: number;
}

function summarize(
  workspace: CodepitWorkspace,
  shellByKey: ReadonlyMap<string, EnvironmentThreadShell>,
  projectByKey: ReadonlyMap<string, Project>,
): WorkspaceSummary {
  const shellByTabId = new Map<string, EnvironmentThreadShell>();
  let top: EnvironmentThreadShell | null = null;
  let activityAt = workspace.createdAt;
  for (const tab of workspace.tabs) {
    if (tab.kind !== "agent") continue;
    const shell = shellByKey.get(`${tab.environmentId}:${tab.threadId}`);
    if (shell === undefined) continue;
    shellByTabId.set(tab.id, shell);
    if (shellUrgency(shell) > shellUrgency(top)) top = shell;
    const at = resolveThreadActivityTimestamp(shell);
    if (at !== null && at > activityAt) activityAt = at;
  }
  const agents = workspace.tabs.filter((tab) => tab.kind === "agent").length;
  return {
    workspace,
    project:
      workspace.projectId === null
        ? null
        : (projectByKey.get(`${workspace.environmentId}:${workspace.projectId}`) ?? null),
    shellByTabId,
    pill: shellStatusPill(top),
    activityAt,
    agents,
    terminals: workspace.tabs.filter((tab) => tab.kind === "terminal").length,
  };
}

/** One entry of the sidebar's own list: a topic with its workspaces, or a loose workspace. */
type SidebarRow =
  | { readonly topic: CodepitTopic; readonly members: ReadonlyArray<WorkspaceSummary> }
  | { readonly topic: null; readonly summary: WorkspaceSummary };

function matchesQuery(summary: WorkspaceSummary, query: string) {
  const haystack = [
    summary.workspace.name,
    summary.project?.title ?? "",
    summary.workspace.cwd,
    ...summary.workspace.tabs.map((tab) => tabTitle(tab, summary.shellByTabId.get(tab.id))),
  ]
    .join("\n")
    .toLowerCase();
  return query
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

function StatusLabel({ pill }: { readonly pill: ThreadStatusPill }) {
  const m = useMessages();
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", pill.colorClass)}>
      <span className={cn("size-1.5 rounded-full", pill.dotClass)} />
      {m(pill.label)}
    </span>
  );
}

function WorkspaceDetails({ summary }: { readonly summary: WorkspaceSummary }) {
  const m = useMessages();
  const { workspace } = summary;
  const note = workspace.notes.trim().split("\n")[0];
  return (
    <ThreadHoverCard title={workspace.name}>
      <span className="truncate font-mono text-2xs" dir="ltr">
        {workspace.cwd}
      </span>
      {workspace.tabs.map((tab) => {
        const shell = summary.shellByTabId.get(tab.id);
        const pill = tab.kind === "agent" ? shellStatusPill(shell ?? null) : null;
        return (
          <span key={tab.id} className="flex min-w-0 items-center gap-1.5">
            {tab.kind === "agent" ? (
              <BotIcon className="size-3 shrink-0" />
            ) : tab.kind === "database" ? (
              <DatabaseIcon className="size-3 shrink-0" />
            ) : (
              <SquareTerminalIcon className="size-3 shrink-0" />
            )}
            <span className="min-w-0 truncate text-foreground/80" dir="auto">
              {tabTitle(tab, shell)}
            </span>
            {pill ? (
              <span className={cn("ml-auto shrink-0", pill.colorClass)}>{m(pill.label)}</span>
            ) : null}
          </span>
        );
      })}
      {note ? (
        <span className="truncate italic" dir="auto">
          {note}
        </span>
      ) : null}
    </ThreadHoverCard>
  );
}

function WorkspaceMenu(props: {
  readonly workspace: CodepitWorkspace;
  readonly topics: ReadonlyArray<CodepitTopic>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: () => void;
  readonly onNewTopic: (workspaceId: string) => void;
}) {
  const router = useRouter();
  const { workspace } = props;
  return (
    <Menu open={props.open} onOpenChange={props.onOpenChange}>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label="Workspace actions"
            className={cn(ROW_ACTION, "-mr-1")}
            onClick={(event) => event.stopPropagation()}
          />
        }
      >
        <MoreHorizontalIcon className="size-3.5" />
      </MenuTrigger>
      {/* React passes clicks in here on to the card, which would open the workspace. */}
      <MenuPopup align="end" onClick={(event) => event.stopPropagation()}>
        <MenuItem onClick={() => void addAgentTab(router, workspace)}>
          <BotIcon /> New agent tab
        </MenuItem>
        <MenuItem onClick={() => void addPlanTab(router, workspace)}>
          <ListTreeIcon /> New plan
        </MenuItem>
        <MenuItem onClick={() => addTerminalTab(router, workspace)}>
          <SquareTerminalIcon /> New terminal tab
        </MenuItem>
        <MenuSeparator />
        <MenuItem onClick={props.onRename}>Rename</MenuItem>
        <MenuSub>
          <MenuSubTrigger>Move to topic</MenuSubTrigger>
          <MenuSubPopup>
            <MenuItem onClick={() => readCodepitState().moveWorkspace(workspace.id, null)}>
              No topic
            </MenuItem>
            {props.topics.map((topic) => (
              <MenuItem
                key={topic.id}
                onClick={() => readCodepitState().moveWorkspace(workspace.id, topic.id)}
              >
                {topic.name}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem onClick={() => props.onNewTopic(workspace.id)}>
              <FolderPlusIcon /> New topic
            </MenuItem>
          </MenuSubPopup>
        </MenuSub>
        <MenuItem onClick={() => readCodepitState().setWorkspaceArchived(workspace.id, true)}>
          <ArchiveIcon /> Archive
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          variant="destructive"
          onClick={() => readCodepitState().removeWorkspace(workspace.id)}
        >
          <Trash2Icon /> Delete workspace
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function WorkspaceCard(props: {
  readonly summary: WorkspaceSummary;
  readonly active: boolean;
  readonly topics: ReadonlyArray<CodepitTopic>;
  readonly onNewTopic: (workspaceId: string) => void;
  /** Search results have no order to change. */
  readonly sortable?: boolean;
  /** Its tabs follow as rows, and the line for a drop after it goes below them. */
  readonly expanded?: boolean;
}) {
  const router = useRouter();
  const { summary } = props;
  const { workspace, project } = summary;
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const dragged = useIsDragged(workspace.id);
  const dropPlace = useDropPlace("workspace", workspace.id);
  const counts: ReactNode[] = [];
  if (summary.agents > 0) {
    counts.push(
      <span key="agents" className="inline-flex items-center gap-1">
        <BotIcon className="size-3" />
        {summary.agents}
      </span>,
    );
  }
  if (summary.terminals > 0) {
    counts.push(
      <span key="terminals" className="inline-flex items-center gap-1">
        <SquareTerminalIcon className="size-3" />
        {summary.terminals}
      </span>,
    );
  }
  const open = () => openCodepitWorkspace(router, workspace);
  return (
    <li
      className={cn("relative list-none py-0.5", dragged && "opacity-50")}
      {...(props.sortable ? dropZone("workspace", workspace.id) : {})}
    >
      <DropLine axis="y" place={props.expanded && dropPlace === "after" ? null : dropPlace} />
      <ThreadHoverCardTrigger
        card={<WorkspaceDetails summary={summary} />}
        disabled={renaming || menuOpen || dragged}
        render={
          <div
            role="button"
            tabIndex={0}
            aria-current={props.active ? "page" : undefined}
            aria-label={workspace.name}
            className={cn(
              ROW_SURFACE,
              props.active ? ROW_ACTIVE : ROW_IDLE,
              dropPlace === "into" && DROP_INTO,
            )}
            {...dragSource("workspace", workspace.id, props.sortable === true && !renaming)}
            onClick={open}
            onDoubleClick={() => setRenaming(true)}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                open();
              }
              if (event.key === "F2") setRenaming(true);
            }}
            onContextMenu={(event: ReactMouseEvent) => {
              event.preventDefault();
              setMenuOpen(true);
            }}
          />
        }
      >
        <div className="relative z-10 px-(--sidebar-row-content-inset) py-(--sidebar-content-inset)">
          <div className="flex h-5 min-w-0 items-center gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-clip">
              {project ? <ProjectFavicon project={project} className="size-4" /> : null}
              <span
                className="min-w-0 truncate text-xs font-normal text-secondary-label"
                dir="auto"
              >
                {project?.title ?? workspace.cwd}
              </span>
            </div>
            <span className="group/sidebar-status-slot relative ml-auto flex h-5 shrink-0 items-stretch justify-end text-xs">
              <span className={SLOT_LABEL}>
                {summary.pill ? (
                  <StatusLabel pill={summary.pill} />
                ) : (
                  <RelativeTimeLabel timestamp={summary.activityAt} />
                )}
              </span>
              <span
                className={cn(SLOT_CONTROLS, menuOpen && "pointer-events-auto static opacity-100")}
              >
                <WorkspaceMenu
                  workspace={workspace}
                  topics={props.topics}
                  open={menuOpen}
                  onOpenChange={setMenuOpen}
                  onRename={() => setRenaming(true)}
                  onNewTopic={props.onNewTopic}
                />
              </span>
            </span>
          </div>
          <div className="mt-1 flex h-5 min-w-0 items-center gap-1.5">
            {renaming ? (
              <InlineRename
                value={workspace.name}
                onDone={(next) => {
                  setRenaming(false);
                  if (next) readCodepitState().renameWorkspace(workspace.id, next);
                }}
              />
            ) : (
              <span
                className="min-w-0 truncate text-start text-sm font-semibold text-sidebar-foreground"
                dir="auto"
              >
                {workspace.name}
              </span>
            )}
          </div>
          {counts.length > 0 ? (
            <div className="mt-1 flex h-5 min-w-0 items-center gap-2.5 text-xs text-secondary-label">
              {counts}
            </div>
          ) : null}
        </div>
      </ThreadHoverCardTrigger>
    </li>
  );
}

/** The branch of the tree one tab sits on; the tab can be dragged along it or off it. */
function TabRow(props: {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitTab;
  readonly shell: EnvironmentThreadShell | undefined;
  readonly active: boolean;
}) {
  const router = useRouter();
  const renameTab = useRenameTab();
  const [renaming, setRenaming] = useState(false);
  const { workspace, tab, shell, active } = props;
  const dragged = useIsDragged(tab.id);
  const dropPlace = useDropPlace("tab", tab.id);
  const pill = tab.kind === "agent" ? shellStatusPill(shell ?? null) : null;
  const title = tabTitle(tab, shell);
  const branch = useTabBranchFolder(tab)?.branch ?? null;
  const startRename = () => {
    if (canRenameTab(tab)) setRenaming(true);
  };
  const close = () => {
    const state = readCodepitState();
    state.removeTab(workspace.id, tab.id);
    if (!active) return;
    const next = state.workspaces
      .find((candidate) => candidate.id === workspace.id)
      ?.tabs.find((candidate) => candidate.id !== tab.id);
    if (next) openCodepitTab(router, workspace, next);
    else void router.navigate({ to: "/" });
  };
  return (
    <li
      className={cn(TREE_BRANCH, dragged && "opacity-50")}
      {...dragSource("tab", tab.id, !renaming)}
      {...dropZone("tab", tab.id)}
    >
      <DropLine axis="y" place={dropPlace} />
      <div
        role="button"
        tabIndex={0}
        aria-current={active ? "page" : undefined}
        className={cn(
          ROW_SURFACE,
          active ? ROW_ACTIVE : ROW_IDLE,
          "flex h-8 items-center gap-2 ps-2 pe-2.5",
        )}
        onClick={() => openCodepitTab(router, workspace, tab)}
        onDoubleClick={startRename}
        onContextMenu={(event) => {
          void showContextMenu(event, [
            ...(canRenameTab(tab) ? [{ label: "Rename", run: startRename }] : []),
            { label: "Close tab", run: close },
          ]);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openCodepitTab(router, workspace, tab);
          }
          if (event.key === "F2") startRename();
        }}
      >
        {tab.kind === "agent" ? (
          <BotIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" />
        ) : tab.kind === "database" ? (
          <DatabaseIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" />
        ) : (
          <SquareTerminalIcon className="size-3.5 shrink-0 text-(--sidebar-icon-color)" />
        )}
        {renaming ? (
          <InlineRename
            value={title}
            onDone={(next) => {
              setRenaming(false);
              if (next) void renameTab(workspace.id, tab, next);
            }}
          />
        ) : (
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-sm",
              active ? "text-sidebar-foreground" : "text-sidebar-foreground/80",
            )}
            dir="auto"
          >
            {title}
          </span>
        )}
        {branch === null || renaming ? null : (
          <span
            className="shrink-0 text-info-foreground"
            title={`Works in a separate folder, on ${branch}`}
          >
            <FolderGit2Icon
              aria-label={`Separate folder, on ${branch}`}
              className="size-3.5 text-current"
            />
          </span>
        )}
        <span className="group/sidebar-status-slot relative flex h-5 shrink-0 items-stretch justify-end text-xs">
          {pill ? (
            <span className={SLOT_LABEL}>
              <StatusLabel pill={pill} />
            </span>
          ) : null}
          <span className={SLOT_CONTROLS}>
            <button
              type="button"
              aria-label="Close tab"
              className={cn(ROW_ACTION, "-mr-1")}
              onClick={(event) => {
                event.stopPropagation();
                close();
              }}
            >
              <XIcon className="size-3.5" />
            </button>
          </span>
        </span>
      </div>
    </li>
  );
}

function TabRows(props: {
  readonly summary: WorkspaceSummary;
  readonly routeTabId: string | null;
}) {
  const { workspace } = props.summary;
  const dragged = useIsDragged(workspace.id);
  const dropPlace = useDropPlace("workspace", workspace.id);
  // Under the workspace's icon: a tree line runs down and branches into each tab.
  return (
    <li className={cn("relative -mt-0.5 list-none", dragged && "opacity-50")}>
      {dropPlace === "after" ? <DropLine axis="y" place="after" /> : null}
      <ul className="ms-3 flex flex-col pb-0.5">
        {workspace.tabs.map((tab) => (
          <TabRow
            key={tab.id}
            workspace={workspace}
            tab={tab}
            shell={props.summary.shellByTabId.get(tab.id)}
            active={props.routeTabId === tab.id}
          />
        ))}
      </ul>
    </li>
  );
}

function TopicHeader(props: {
  readonly topic: CodepitTopic;
  readonly count: number;
  /** Just made, so it opens with its name ready to type. */
  readonly naming: boolean;
  /** Its workspaces follow, and the line for a drop after the topic goes below them. */
  readonly open: boolean;
  readonly onNewWorkspace: (topicId: string) => void;
}) {
  const { topic } = props;
  const [renaming, setRenaming] = useState(props.naming);
  const dragged = useIsDragged(topic.id);
  const dropPlace = useDropPlace("topic", topic.id);
  if (renaming) {
    return (
      <li className="mx-0.5 mt-2 flex h-8 list-none items-center px-1">
        <InlineRename
          value={topic.name}
          onDone={(next) => {
            setRenaming(false);
            if (next) readCodepitState().renameTopic(topic.id, next);
          }}
        />
      </li>
    );
  }
  return (
    <li
      className={cn(
        "group/topic relative mx-0.5 mt-2 list-none rounded-md",
        dragged && "opacity-50",
        dropPlace === "into" && DROP_INTO,
      )}
      {...dragSource("topic", topic.id)}
      {...dropZone("topic", topic.id)}
      onDoubleClick={() => setRenaming(true)}
    >
      <DropLine axis="y" place={props.open && dropPlace === "after" ? null : dropPlace} />
      <CollapsibleSectionHeader
        expanded={!topic.collapsed}
        onClick={() => readCodepitState().toggleTopic(topic.id)}
        accessory={<span className="font-normal tabular-nums">{props.count}</span>}
      >
        {topic.name}
      </CollapsibleSectionHeader>
      <span className="absolute inset-y-0 right-0 flex items-center bg-sidebar opacity-0 group-hover/topic:opacity-100 has-data-popup-open:opacity-100">
        <Menu>
          <MenuTrigger
            render={<button type="button" aria-label="Topic actions" className={ROW_ACTION} />}
          >
            <MoreHorizontalIcon className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => props.onNewWorkspace(topic.id)}>New workspace here</MenuItem>
            <MenuItem onClick={() => setRenaming(true)}>Rename topic</MenuItem>
            <MenuSeparator />
            <MenuItem
              variant="destructive"
              onClick={() => readCodepitState().removeTopic(topic.id)}
            >
              Remove topic (keeps workspaces)
            </MenuItem>
          </MenuPopup>
        </Menu>
      </span>
    </li>
  );
}

/** Set in from the heading, so a loose workspace below the topic doesn't look like part of it. */
function TopicWorkspaces(props: { readonly topicId: string; readonly children: ReactNode }) {
  const dropPlace = useDropPlace("topic", props.topicId);
  return (
    <li className="relative list-none">
      {dropPlace === "after" ? <DropLine axis="y" place="after" /> : null}
      <ul className="ms-2.5 flex flex-col gap-px border-s border-sidebar-border ps-1">
        {props.children}
      </ul>
    </li>
  );
}

function ArchivedRow({ summary }: { readonly summary: WorkspaceSummary }) {
  const router = useRouter();
  const { workspace, project } = summary;
  const restore = () => readCodepitState().setWorkspaceArchived(workspace.id, false);
  return (
    <li className="list-none">
      <div
        role="button"
        tabIndex={0}
        className={cn(
          ROW_SURFACE,
          "flex h-9 items-center gap-2.5 px-2.5 text-sidebar-muted-foreground/75 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
        onClick={() => {
          restore();
          openCodepitWorkspace(router, workspace);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            restore();
            openCodepitWorkspace(router, workspace);
          }
        }}
      >
        {project ? (
          <span className="flex shrink-0 opacity-60">
            <ProjectFavicon project={project} className="size-4" />
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-sm" dir="auto">
          {workspace.name}
        </span>
        <span className="group/sidebar-status-slot relative ml-auto flex h-6 shrink-0 items-stretch justify-end text-xs">
          <span className={SLOT_LABEL}>
            <RelativeTimeLabel timestamp={workspace.archivedAt ?? summary.activityAt} />
          </span>
          <span className={SLOT_CONTROLS}>
            <button
              type="button"
              aria-label="Restore workspace"
              className={ROW_ACTION}
              onClick={(event) => {
                event.stopPropagation();
                restore();
              }}
            >
              <Undo2Icon className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="Delete workspace"
              className={cn(ROW_ACTION, "-mr-1")}
              onClick={(event) => {
                event.stopPropagation();
                readCodepitState().removeWorkspace(workspace.id);
              }}
            >
              <Trash2Icon className="size-3.5" />
            </button>
          </span>
        </span>
      </div>
    </li>
  );
}

/** The left sidebar: workspaces in place of threads, styled like the thread list. */
export function WorkspaceSidebar() {
  const router = useRouter();
  const topics = useCodepitStore((state) => state.topics);
  const workspaces = useCodepitStore((state) => state.workspaces);
  const sidebarOrder = useCodepitStore((state) => state.sidebarOrder);
  const activeWorkspaceId = useCodepitStore((state) => state.activeWorkspaceId);
  const routeTab = useRouteCodepitTab();
  const attention = useCodepitAttention(workspaces);
  const environmentId = usePrimaryEnvironmentId();
  const shells = useQuietThreadShells();
  const projects = useProjects();
  const [query, setQuery] = useState("");
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; topicId: string | null }>({
    open: false,
    topicId: null,
  });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [namingTopicId, setNamingTopicId] = useState<string | null>(null);
  const dropArea = useDropArea("y", routeTab?.tab.id ?? null);
  useCodepitShortcuts(routeTab, attention);
  useHerdrAutoImport();

  const shellByKey = new Map(shells.map((shell) => [`${shell.environmentId}:${shell.id}`, shell]));
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project]),
  );
  const summaries = workspaces.map((workspace) => summarize(workspace, shellByKey, projectByKey));
  const live = summaries.filter((summary) => !summary.workspace.archivedAt);
  const archived = summaries
    .filter((summary) => summary.workspace.archivedAt)
    .toSorted((a, b) => (b.workspace.archivedAt ?? "").localeCompare(a.workspace.archivedAt ?? ""));
  const currentWorkspaceId = routeTab?.workspace.id ?? activeWorkspaceId;
  const routeTabId = routeTab?.tab.id ?? null;
  const trimmedQuery = query.trim().toLowerCase();
  const results =
    trimmedQuery === "" ? null : summaries.filter((summary) => matchesQuery(summary, trimmedQuery));
  const waiting = attention.filter((entry) => entry.urgency === 3).length;
  const openDialog = (topicId: string | null) => setDialog({ open: true, topicId });
  const sidebar = useSidebar();
  const compact = !sidebar.open && !sidebar.isMobile;
  const newWorkspaceDialog = (
    <NewWorkspaceDialog
      key={dialog.open ? `open:${dialog.topicId}` : "closed"}
      open={dialog.open}
      onOpenChange={(next) => setDialog((current) => ({ ...current, open: next }))}
      defaultTopicId={dialog.topicId}
    />
  );

  const addTopic = () => {
    const topicId = readCodepitState().addTopic(`Topic ${topics.length + 1}`);
    setNamingTopicId(topicId);
    return topicId;
  };
  const moveToNewTopic = (workspaceId: string) =>
    readCodepitState().moveWorkspace(workspaceId, addTopic());
  const topicById = new Map(topics.map((topic) => [topic.id, topic]));
  const liveById = new Map(live.map((summary) => [summary.workspace.id, summary]));
  const rows = sidebarRows({ topics, workspaces, sidebarOrder }).flatMap((id): SidebarRow[] => {
    const topic = topicById.get(id);
    if (topic) {
      return [{ topic, members: live.filter((summary) => summary.workspace.topicId === id) }];
    }
    const summary = liveById.get(id);
    return summary ? [{ topic: null, summary }] : [];
  });

  const renderWorkspace = (summary: WorkspaceSummary) => {
    const active = summary.workspace.id === currentWorkspaceId;
    const expanded = active && routeTab !== null && summary.workspace.tabs.length > 0;
    return [
      <WorkspaceCard
        key={summary.workspace.id}
        summary={summary}
        active={active}
        topics={topics}
        onNewTopic={moveToNewTopic}
        sortable
        expanded={expanded}
      />,
      expanded ? (
        <TabRows key={`${summary.workspace.id}:tabs`} summary={summary} routeTabId={routeTabId} />
      ) : null,
    ];
  };

  if (compact) {
    return (
      <>
        <CompactWorkspaceSidebar
          rows={rows}
          currentWorkspaceId={currentWorkspaceId}
          routeTabId={routeTabId}
          onSearch={() => {
            sidebar.setOpen(true);
            requestAnimationFrame(() => searchInputRef.current?.focus());
          }}
          onNewWorkspace={() => openDialog(null)}
          onExpand={() => sidebar.setOpen(true)}
        />
        {newWorkspaceDialog}
      </>
    );
  }

  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1]">
            <div className="isolate flex items-center gap-1">
              <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
                <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
                <SidebarInput
                  ref={searchInputRef}
                  nativeInput
                  type="search"
                  dir="auto"
                  value={query}
                  placeholder="Search"
                  aria-label="Search workspaces"
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setQuery("");
                    if (event.key === "Enter" && results?.[0]) {
                      openCodepitWorkspace(router, results[0].workspace);
                      setQuery("");
                    }
                  }}
                  className="min-w-0 flex-1"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear workspace search"
                    className={ROW_ACTION}
                    onClick={() => {
                      setQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    <XIcon className="size-3" />
                  </button>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center">
                {waiting > 0 ? (
                  <button
                    type="button"
                    className="mx-1 rounded-full bg-warning/20 px-1.5 text-2xs font-medium text-warning-foreground tabular-nums hover:bg-warning/30"
                    title="Agents waiting for you. Click or press Alt+` to jump to the next one."
                    onClick={() => jumpToNextAttention(router, attention, routeTabId)}
                  >
                    {waiting}
                  </button>
                ) : null}
                <Menu>
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label="More workspace actions"
                        className={cn(ROW_ACTION, "size-7 justify-center")}
                      />
                    }
                  >
                    <MoreHorizontalIcon className="size-4" />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem onClick={addTopic}>
                      <FolderPlusIcon /> New topic
                    </MenuItem>
                    <MenuItem
                      disabled={environmentId === null}
                      onClick={() => {
                        if (environmentId !== null) void runHerdrImport(environmentId, false);
                      }}
                    >
                      <DownloadIcon /> Import from herdr
                    </MenuItem>
                  </MenuPopup>
                </Menu>
                <SidebarHeaderIconButton label="New workspace" onClick={() => openDialog(null)}>
                  <SquarePenIcon />
                </SidebarHeaderIconButton>
              </div>
            </div>
          </SidebarGroup>
        }
      >
        <SidebarGroup className="flex-1" role="presentation">
          {results !== null ? (
            results.length > 0 ? (
              <ul className="flex flex-col gap-px">
                {results.map((summary) => (
                  <WorkspaceCard
                    key={summary.workspace.id}
                    summary={summary}
                    active={summary.workspace.id === currentWorkspaceId}
                    topics={topics}
                    onNewTopic={moveToNewTopic}
                  />
                ))}
              </ul>
            ) : (
              <p
                role="status"
                className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
              >
                No workspaces found
              </p>
            )
          ) : (
            <ul className="relative flex flex-1 flex-col gap-px" {...dropArea}>
              {workspaces.length === 0 ? (
                <li className="flex list-none flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/60">
                  <span>No workspaces yet</span>
                  <button type="button" className={EMPTY_ACTION} onClick={() => openDialog(null)}>
                    <SquarePenIcon className="-mx-0.5 size-3" />
                    New workspace
                  </button>
                  {environmentId !== null ? (
                    <button
                      type="button"
                      className={EMPTY_ACTION}
                      onClick={() => void runHerdrImport(environmentId, false)}
                    >
                      <DownloadIcon className="-mx-0.5 size-3" />
                      Import from herdr
                    </button>
                  ) : null}
                </li>
              ) : null}
              {rows.flatMap((row) => {
                if (row.topic === null) return renderWorkspace(row.summary);
                const { topic, members } = row;
                const open = !topic.collapsed && members.length > 0;
                return [
                  <TopicHeader
                    key={`topic:${topic.id}`}
                    topic={topic}
                    count={members.length}
                    naming={topic.id === namingTopicId}
                    open={open}
                    onNewWorkspace={openDialog}
                  />,
                  open ? (
                    <TopicWorkspaces key={`topic:${topic.id}:workspaces`} topicId={topic.id}>
                      {members.flatMap(renderWorkspace)}
                    </TopicWorkspaces>
                  ) : null,
                ];
              })}
              {rows.length > 0 ? (
                <li aria-hidden className="min-h-8 flex-1 list-none" {...dropZone("end", "")} />
              ) : null}
              {archived.length > 0 ? (
                <li className="relative mx-0.5 mt-auto h-8 list-none pt-2">
                  <CollapsibleSectionHeader
                    expanded={archivedOpen}
                    onClick={() => setArchivedOpen(!archivedOpen)}
                    accessory={<span className="font-normal tabular-nums">{archived.length}</span>}
                  >
                    Archived
                  </CollapsibleSectionHeader>
                </li>
              ) : null}
              {archivedOpen
                ? archived.map((summary) => (
                    <ArchivedRow key={summary.workspace.id} summary={summary} />
                  ))
                : null}
            </ul>
          )}
        </SidebarGroup>
      </SidebarContent>
      <SidebarChromeFooter isElectron={isElectron} showUtilityLinks={false} />
      <div className="hidden shrink-0 px-2 pb-2 md:flex">
        <button
          type="button"
          aria-label="Collapse sidebar"
          title="Collapse sidebar (Ctrl+B)"
          className="flex size-8 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => sidebar.setOpen(false)}
        >
          <PanelLeftCloseIcon className="size-4" />
        </button>
      </div>
      {newWorkspaceDialog}
    </>
  );
}

function CompactButton(props: {
  readonly label: string;
  readonly active?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            aria-current={props.active ? "page" : undefined}
            className={cn(
              "relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              props.active
                ? "bg-sidebar-row-active text-sidebar-foreground"
                : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
            )}
            onClick={props.onClick}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup side="right">{props.label}</TooltipPopup>
    </Tooltip>
  );
}

function CompactDragRow(props: {
  readonly kind: "workspace" | "tab";
  readonly id: string;
  readonly children: ReactNode;
}) {
  const dragged = useIsDragged(props.id);
  const dropPlace = useDropPlace(props.kind, props.id);
  return (
    <div
      className={cn(
        "relative rounded-md",
        dragged && "opacity-50",
        dropPlace === "into" && DROP_INTO,
      )}
      {...dragSource(props.kind, props.id)}
      {...dropZone(props.kind, props.id)}
    >
      <DropLine axis="y" place={dropPlace} />
      {props.children}
    </div>
  );
}

/** Codepit: the collapsed sidebar stays on screen as a column of workspace avatars. */
function CompactWorkspaceSidebar(props: {
  readonly rows: ReadonlyArray<SidebarRow>;
  readonly currentWorkspaceId: string | null;
  readonly routeTabId: string | null;
  readonly onSearch: () => void;
  readonly onNewWorkspace: () => void;
  readonly onExpand: () => void;
}) {
  const router = useRouter();
  const dropArea = useDropArea("y", props.routeTabId);
  const groups: WorkspaceSummary[][] = [];
  for (const row of props.rows) {
    const last = groups.at(-1);
    if (row.topic !== null) {
      if (!row.topic.collapsed && row.members.length > 0) groups.push([...row.members]);
    } else if (last?.[0]?.workspace.topicId === null) {
      last.push(row.summary);
    } else {
      groups.push([row.summary]);
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-1 py-2">
      <Link
        to="/"
        aria-label="Codepit home"
        className={cn(
          "mb-1 flex size-9 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          isElectron && "[-webkit-app-region:no-drag]",
        )}
      >
        <CodepitLogo className="size-6" />
      </Link>
      <CompactButton label="Search workspaces" onClick={props.onSearch}>
        <SearchIcon className="size-4" />
      </CompactButton>
      <CompactButton label="New workspace" onClick={props.onNewWorkspace}>
        <SquarePenIcon className="size-4" />
      </CompactButton>
      <div
        className="flex min-h-0 w-full flex-1 scrollbar-gutter-both flex-col items-center gap-1 overflow-y-auto pt-1"
        {...dropArea}
      >
        {groups.map((group, index) => (
          <div key={group[0]!.workspace.id} className="flex w-full flex-col items-center gap-1">
            {index > 0 ? <span aria-hidden className="my-1 h-px w-6 bg-sidebar-border" /> : null}
            {group.map((summary) => {
              const { workspace } = summary;
              const active = workspace.id === props.currentWorkspaceId;
              const identity = deriveProjectIdentity(workspace.name);
              return (
                <div key={workspace.id} className="flex flex-col items-center gap-0.5">
                  <CompactDragRow kind="workspace" id={workspace.id}>
                    <CompactButton
                      label={workspace.name}
                      active={active}
                      onClick={() => openCodepitWorkspace(router, workspace)}
                    >
                      <ProjectMonogram
                        text={identity.monogram}
                        color={identity.color}
                        className="size-6"
                      />
                      {summary.pill ? (
                        <span
                          aria-hidden
                          className={cn(
                            "absolute top-1 right-1 size-2 rounded-full ring-2 ring-sidebar",
                            summary.pill.dotClass,
                          )}
                        />
                      ) : null}
                    </CompactButton>
                  </CompactDragRow>
                  {active
                    ? workspace.tabs.map((tab) => (
                        <CompactDragRow key={tab.id} kind="tab" id={tab.id}>
                          <CompactButton
                            label={tabTitle(tab, summary.shellByTabId.get(tab.id))}
                            active={tab.id === props.routeTabId}
                            onClick={() => openCodepitTab(router, workspace, tab)}
                          >
                            {tab.kind === "agent" ? (
                              <BotIcon className="size-3.5" />
                            ) : tab.kind === "database" ? (
                              <DatabaseIcon className="size-3.5" />
                            ) : (
                              <SquareTerminalIcon className="size-3.5" />
                            )}
                          </CompactButton>
                        </CompactDragRow>
                      ))
                    : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <CompactButton label="Expand sidebar" onClick={props.onExpand}>
        <PanelLeftOpenIcon className="size-4" />
      </CompactButton>
    </div>
  );
}
