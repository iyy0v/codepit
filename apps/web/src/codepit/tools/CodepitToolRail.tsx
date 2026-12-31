import { useRouter } from "@tanstack/react-router";
import {
  BellIcon,
  BellOffIcon,
  BoxesIcon,
  DatabaseIcon,
  FolderGit2Icon,
  FolderTreeIcon,
  GaugeIcon,
  GitBranchIcon,
  MailIcon,
  NotebookPenIcon,
  PaletteIcon,
  ServerIcon,
  SettingsIcon,
  ShieldIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { lazy, Suspense, type CSSProperties, type ReactNode } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { hasDesktopNotifications } from "../../threadNotifications";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  readCodepitState,
  useCodepitStore,
  type CodepitTab,
  type CodepitToolId,
  type CodepitWorkspace,
} from "../codepitStore";
import {
  dragSource,
  DropLine,
  dropZone,
  useDropArea,
  useDropPlace,
  useIsDragged,
} from "../codepitDrag";
import { moveTool, orderedTools } from "../codepitMoves";
import { CodepitSessionRestore } from "../CodepitSessionRestore";
import { PaneResizeHandle } from "../PaneResizeHandle";
import { useMailRequestToast } from "../mail/mailClient";
import { inTabFolder, useTabBranchFolder, type BranchFolder } from "../tabFolder";
import { useRouteCodepitTab } from "../useRouteCodepitTab";
import { DatabasesTool, useDatabaseRequestToast } from "./DatabasesTool";
import { DockerTool } from "./DockerTool";
import { FilesTool } from "./FilesTool";
import { GitTool } from "./GitTool";
import { NotesTool } from "./NotesTool";
import { ReposTool } from "./ReposTool";
import { ServersTool } from "./ServersTool";
import { ThemesTool } from "./ThemesTool";
import { UsageTool } from "./UsageTool";
import { useToolDots, type ToolDot } from "./useToolDots";
import { useVpnLoginToast, VpnTool } from "./VpnTool";
import { useCodepitDefaultTheme } from "../useCodepitDefaultTheme";

const MailTool = lazy(() => import("./MailTool").then((module) => ({ default: module.MailTool })));

export const CODEPIT_RAIL_WIDTH = 44;

const TOOLS: ReadonlyArray<{ id: CodepitToolId; label: string; icon: LucideIcon }> = [
  { id: "files", label: "Files", icon: FolderTreeIcon },
  { id: "git", label: "Git", icon: GitBranchIcon },
  { id: "repos", label: "Repos", icon: FolderGit2Icon },
  { id: "servers", label: "Servers", icon: ServerIcon },
  { id: "docker", label: "Docker", icon: BoxesIcon },
  { id: "databases", label: "Databases", icon: DatabaseIcon },
  { id: "email", label: "Email", icon: MailIcon },
  { id: "vpn", label: "VPN", icon: ShieldIcon },
  { id: "notes", label: "Notes", icon: NotebookPenIcon },
  { id: "usage", label: "Usage", icon: GaugeIcon },
  { id: "themes", label: "Themes", icon: PaletteIcon },
];

/** These show the shown tab's own branch folder, when it has one. */
const BRANCH_TOOLS: ReadonlySet<CodepitToolId> = new Set(["files", "git", "databases"]);

const RAIL_BUTTON =
  "relative flex size-8 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** The workspace the tools act on: the shown one, else the last one opened. */
function useToolContext(): { workspace: CodepitWorkspace | null; tab: CodepitTab | null } {
  const routeTab = useRouteCodepitTab();
  const fallback = useCodepitStore((state) =>
    state.workspaces.find(
      (workspace) => workspace.id === state.activeWorkspaceId && !workspace.archivedAt,
    ),
  );
  if (routeTab) return { workspace: routeTab.workspace, tab: routeTab.tab };
  return { workspace: fallback ?? null, tab: null };
}

/** Width the rail and its open panel take from the window's right edge. */
export function useCodepitToolsWidth(): number {
  const open = useCodepitStore((state) => state.activeTool !== null);
  const width = useCodepitStore((state) => state.toolPanelWidth);
  return CODEPIT_RAIL_WIDTH + (open ? width : 0);
}

const DOT_TONE: Record<ToolDot["tone"], string> = {
  good: "bg-success",
  busy: "bg-warning",
  bad: "bg-destructive",
  info: "bg-info",
  quiet: "bg-muted-foreground/60",
};

/** One tool: opens its panel, shows its dot, and can be dragged up or down the rail. */
function ToolButton(props: {
  readonly tool: (typeof TOOLS)[number];
  readonly active: boolean;
  readonly dot: ToolDot | null;
}) {
  const { tool, dot } = props;
  const place = useDropPlace("tool", tool.id);
  const dragged = useIsDragged(tool.id);
  return (
    <div
      {...dragSource("tool", tool.id)}
      {...dropZone("tool", tool.id)}
      className={cn("relative", dragged && "opacity-40")}
    >
      <DropLine axis="y" place={place} />
      <RailButton
        label={dot === null ? tool.label : `${tool.label}: ${dot.label}`}
        active={props.active}
        onClick={() => readCodepitState().toggleTool(tool.id)}
      >
        <tool.icon className="size-4" />
        {dot === null ? null : (
          <span
            data-codepit-tool-dot={dot.tone}
            className={cn("absolute top-1 right-1 size-2 rounded-full", DOT_TONE[dot.tone])}
          />
        )}
      </RailButton>
    </div>
  );
}

function RailButton(props: {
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
            aria-pressed={props.active}
            className={cn(
              RAIL_BUTTON,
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
      <TooltipPopup side="left">{props.label}</TooltipPopup>
    </Tooltip>
  );
}

function NeedsWorkspace({ label }: { readonly label: string }) {
  return (
    <p className="px-3 py-2 text-xs text-muted-foreground">
      Open a workspace to see its {label.toLowerCase()}.
    </p>
  );
}

function ToolBody(props: {
  readonly tool: CodepitToolId;
  readonly workspace: CodepitWorkspace | null;
  readonly tab: CodepitTab | null;
  readonly folder: BranchFolder | null;
}) {
  const environmentId = usePrimaryEnvironmentId();
  const { tool, workspace, tab, folder } = props;
  switch (tool) {
    case "docker":
      return environmentId ? (
        <DockerTool
          environmentId={workspace?.environmentId ?? environmentId}
          workspace={workspace}
        />
      ) : null;
    case "databases":
      return environmentId || workspace ? (
        <DatabasesTool
          workspace={workspace}
          folder={folder}
          environmentId={workspace?.environmentId ?? environmentId!}
        />
      ) : null;
    case "email":
      return environmentId || workspace ? (
        <Suspense fallback={null}>
          <MailTool
            workspace={workspace}
            environmentId={workspace?.environmentId ?? environmentId!}
          />
        </Suspense>
      ) : null;
    case "vpn":
      return environmentId ? (
        <VpnTool environmentId={workspace?.environmentId ?? environmentId} workspace={workspace} />
      ) : null;
    case "usage":
      return <UsageTool environmentId={workspace?.environmentId ?? environmentId} tab={tab} />;
    case "repos":
      return <ReposTool workspace={workspace} />;
    case "themes":
      return <ThemesTool />;
    case "files":
      return workspace ? (
        <FilesTool workspace={inTabFolder(workspace, folder)} tab={tab} />
      ) : (
        <NeedsWorkspace label="files" />
      );
    case "git":
      return workspace ? (
        <GitTool workspace={workspace} tab={tab} folder={folder} />
      ) : (
        <NeedsWorkspace label="git" />
      );
    case "servers":
      return workspace ? <ServersTool workspace={workspace} /> : <NeedsWorkspace label="servers" />;
    case "notes":
      return <NotesTool workspace={workspace} />;
  }
}

async function notificationsAllowed(): Promise<boolean> {
  if (typeof Notification === "undefined" || !window.isSecureContext) {
    toastManager.add({
      type: "warning",
      title: "Notifications need the desktop app, or a browser over HTTPS or localhost.",
    });
    return false;
  }
  const permission = await Notification.requestPermission().catch(() => "denied" as const);
  if (permission === "granted") return true;
  toastManager.add({
    type: "warning",
    title: "Allow notifications for Codepit in your browser or system settings, then try again.",
  });
  return false;
}

/** Desktop notifications when an agent needs you or finishes, while Codepit is in the background. */
function NotificationsButton() {
  const mode = useClientSettings((settings) => settings.notificationMode);
  const enabled = hasDesktopNotifications(mode);
  const withSound = mode === "sound" || mode === "notifications-and-sound";
  const toggle = async () => {
    if (enabled) {
      await updateClientSettings({ notificationMode: withSound ? "sound" : "off" });
      return;
    }
    if (!(await notificationsAllowed())) return;
    await updateClientSettings({
      notificationMode: withSound ? "notifications-and-sound" : "notifications",
    });
  };
  return (
    <RailButton
      label={enabled ? "Desktop notifications on" : "Desktop notifications off"}
      active={enabled}
      onClick={() => void toggle()}
    >
      {enabled ? <BellIcon className="size-4" /> : <BellOffIcon className="size-4" />}
    </RailButton>
  );
}

/** Codepit: an icon rail on the window's right edge; each icon opens its tool in a panel. */
export function CodepitToolRail() {
  const router = useRouter();
  const activeTool = useCodepitStore((state) => state.activeTool);
  const width = useCodepitStore((state) => state.toolPanelWidth);
  const { workspace, tab } = useToolContext();
  const folder = useTabBranchFolder(tab);
  const tool = TOOLS.find((candidate) => candidate.id === activeTool) ?? null;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId = workspace?.environmentId ?? primaryEnvironmentId;
  useVpnLoginToast(environmentId);
  useDatabaseRequestToast(environmentId);
  useMailRequestToast(environmentId);
  const dots = useToolDots(environmentId, workspace, folder);
  const order = orderedTools(
    TOOLS.map(({ id }) => id),
    useCodepitStore((state) => state.toolOrder),
  );
  const dropArea = useDropArea("y", null, (id, beside) => {
    const dropped = order.find((candidate) => candidate === id);
    if (dropped) readCodepitState().setToolOrder(moveTool(order, dropped, beside));
  });
  useCodepitDefaultTheme();

  return (
    <>
      {tool ? (
        <aside
          aria-label={tool.label}
          data-codepit-tool-panel=""
          className="relative flex h-dvh w-(--codepit-tool-width) shrink-0 flex-col border-l border-border bg-sidebar text-sidebar-foreground"
          style={{ "--codepit-tool-width": `${width}px` } as CSSProperties}
        >
          <PaneResizeHandle
            label={`Resize ${tool.label.toLowerCase()} panel`}
            readWidth={() => readCodepitState().toolPanelWidth}
            onWidth={(next) => readCodepitState().setToolPanelWidth(next)}
            onReset={() => readCodepitState().setToolPanelWidth(360)}
          />
          <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
            <tool.icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="text-sm font-medium">{tool.label}</span>
            {workspace &&
            tool.id !== "usage" &&
            tool.id !== "themes" &&
            tool.id !== "repos" &&
            tool.id !== "notes" ? (
              <span className="min-w-0 truncate text-xs text-muted-foreground" dir="auto">
                {workspace.name}
                {folder?.branch && BRANCH_TOOLS.has(tool.id) ? ` · ${folder.branch}` : ""}
              </span>
            ) : null}
            <button
              type="button"
              aria-label={`Close ${tool.label.toLowerCase()}`}
              className="ml-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground"
              onClick={() => readCodepitState().setActiveTool(null)}
            >
              <XIcon className="size-3.5" />
            </button>
          </header>
          <ToolBody tool={tool.id} workspace={workspace} tab={tab} folder={folder} />
        </aside>
      ) : null}
      <nav
        aria-label="Tools"
        data-codepit-tool-rail=""
        className="flex h-dvh shrink-0 flex-col items-center gap-1 border-l border-border bg-sidebar py-2"
        style={{ width: CODEPIT_RAIL_WIDTH }}
      >
        <div className="flex flex-col gap-1" {...dropArea}>
          {order.map((id) => {
            const candidate = TOOLS.find((each) => each.id === id);
            return candidate ? (
              <ToolButton
                key={id}
                tool={candidate}
                active={id === activeTool}
                dot={dots[id] ?? null}
              />
            ) : null;
          })}
        </div>
        <div className="mt-auto" />
        <NotificationsButton />
        <RailButton label="Settings" onClick={() => void router.navigate({ to: "/settings" })}>
          <SettingsIcon className="size-4" />
        </RailButton>
      </nav>
      <CodepitSessionRestore />
    </>
  );
}
