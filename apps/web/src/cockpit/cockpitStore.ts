import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../lib/storage";
import { randomUUID } from "../lib/utils";

/**
 * Cockpit: topics hold workspaces, and a workspace holds tabs. An agent tab is an ordinary
 * thread; a terminal tab is a terminal owned by the workspace itself. Kept on this device only.
 */

export interface CockpitAgentTab {
  readonly id: string;
  readonly kind: "agent";
  readonly environmentId: EnvironmentId;
  /** Allocated with the draft, so it is the server thread's id once the draft is sent. */
  readonly threadId: ThreadId;
  /** Set until the draft is sent; the tab then opens the server thread. */
  readonly draftId: string | null;
}

export interface CockpitTerminalTab {
  readonly id: string;
  readonly kind: "terminal";
  readonly terminalId: string;
  readonly title: string;
  /** Typed into the shell once, when the terminal first opens (from a template). */
  readonly startupCommand?: string | undefined;
  /** Where the shell starts; the workspace folder when unset. */
  readonly cwd?: string | undefined;
  /** Typed into the shell when Cockpit starts and the shell is idle, to bring a dev server back. */
  readonly restoreCommand?: string | undefined;
}

export type CockpitTab = CockpitAgentTab | CockpitTerminalTab;

/** Classic: edge-to-edge panes. Cards: every region floats as a rounded card. */
export type CockpitLayoutStyle = "classic" | "cards";

export type CockpitToolId =
  | "files"
  | "git"
  | "repos"
  | "servers"
  | "docker"
  | "notes"
  | "usage"
  | "themes";

export interface CockpitWorkspace {
  readonly id: string;
  readonly name: string;
  readonly topicId: string | null;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly cwd: string;
  readonly tabs: ReadonlyArray<CockpitTab>;
  readonly activeTabId: string | null;
  /** Tab shown beside the active one, when the workspace is split. */
  readonly splitTabId: string | null;
  readonly notes: string;
  /** New agent chats in this workspace start with the notes in their prompt. */
  readonly shareNotes?: boolean | undefined;
  readonly createdAt: string;
  /** Where an imported workspace came from, such as `herdr:w5`; keeps imports from repeating. */
  readonly origin?: string | undefined;
  /** Set while the workspace sits in the Archived shelf. */
  readonly archivedAt?: string | null | undefined;
}

export interface CockpitTopic {
  readonly id: string;
  readonly name: string;
  readonly collapsed: boolean;
}

interface CockpitState {
  readonly topics: ReadonlyArray<CockpitTopic>;
  readonly workspaces: ReadonlyArray<CockpitWorkspace>;
  readonly activeWorkspaceId: string | null;
  /** The tool shown in the right panel; null when the panel is closed. */
  readonly activeTool: CockpitToolId | null;
  readonly toolPanelWidth: number;
  /** The herdr import runs by itself once; later runs come from the menu. */
  readonly herdrImportOffered: boolean;
  /** Cockpit applied its default theme once; later choices are the user's own. */
  readonly defaultThemeApplied: boolean;
  readonly splitWidth: number;
  /** The phase list beside a chat is folded into a thin strip. */
  readonly phaseRailCollapsed: boolean;
  readonly layoutStyle: CockpitLayoutStyle;

  readonly addTopic: (name: string) => string;
  readonly renameTopic: (topicId: string, name: string) => void;
  readonly removeTopic: (topicId: string) => void;
  readonly toggleTopic: (topicId: string) => void;

  readonly addWorkspace: (input: {
    readonly name: string;
    readonly topicId: string | null;
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId | null;
    readonly cwd: string;
    readonly origin?: string;
  }) => string;
  /** Adds a whole workspace at once (imports), without making it active. */
  readonly importWorkspace: (workspace: CockpitWorkspace) => void;
  readonly renameWorkspace: (workspaceId: string, name: string) => void;
  readonly moveWorkspace: (workspaceId: string, topicId: string | null) => void;
  readonly removeWorkspace: (workspaceId: string) => void;
  readonly setWorkspaceArchived: (workspaceId: string, archived: boolean) => void;
  readonly setActiveWorkspace: (workspaceId: string | null) => void;
  readonly setNotes: (workspaceId: string, notes: string) => void;
  readonly setShareNotes: (workspaceId: string, shareNotes: boolean) => void;

  readonly addTab: (workspaceId: string, tab: CockpitTab, options?: { activate?: boolean }) => void;
  readonly updateTab: (workspaceId: string, tabId: string, patch: Partial<CockpitTab>) => void;
  readonly removeTab: (workspaceId: string, tabId: string) => void;
  readonly setActiveTab: (workspaceId: string, tabId: string) => void;
  readonly moveTab: (workspaceId: string, tabId: string, toIndex: number) => void;
  readonly setSplitTab: (workspaceId: string, tabId: string | null) => void;

  /** Opens the tool, or closes the panel when it already shows that tool. */
  readonly toggleTool: (tool: CockpitToolId) => void;
  readonly setActiveTool: (tool: CockpitToolId | null) => void;
  readonly setToolPanelWidth: (width: number) => void;
  readonly setHerdrImportOffered: () => void;
  readonly setDefaultThemeApplied: () => void;
  readonly setSplitWidth: (width: number) => void;
  readonly setPhaseRailCollapsed: (collapsed: boolean) => void;
  readonly setLayoutStyle: (style: CockpitLayoutStyle) => void;
}

const mapWorkspace = (
  workspaces: ReadonlyArray<CockpitWorkspace>,
  workspaceId: string,
  update: (workspace: CockpitWorkspace) => CockpitWorkspace,
) => workspaces.map((workspace) => (workspace.id === workspaceId ? update(workspace) : workspace));

export const useCockpitStore = create<CockpitState>()(
  persist(
    (set) => ({
      topics: [],
      workspaces: [],
      activeWorkspaceId: null,
      activeTool: null,
      toolPanelWidth: 360,
      herdrImportOffered: false,
      defaultThemeApplied: false,
      splitWidth: 560,
      phaseRailCollapsed: false,
      layoutStyle: "classic",

      addTopic: (name) => {
        const id = randomUUID();
        set((state) => ({ topics: [...state.topics, { id, name, collapsed: false }] }));
        return id;
      },
      renameTopic: (topicId, name) =>
        set((state) => ({
          topics: state.topics.map((topic) => (topic.id === topicId ? { ...topic, name } : topic)),
        })),
      removeTopic: (topicId) =>
        set((state) => ({
          topics: state.topics.filter((topic) => topic.id !== topicId),
          // Workspaces stay; they move to the ungrouped list.
          workspaces: state.workspaces.map((workspace) =>
            workspace.topicId === topicId ? { ...workspace, topicId: null } : workspace,
          ),
        })),
      toggleTopic: (topicId) =>
        set((state) => ({
          topics: state.topics.map((topic) =>
            topic.id === topicId ? { ...topic, collapsed: !topic.collapsed } : topic,
          ),
        })),

      addWorkspace: (input) => {
        const id = randomUUID();
        set((state) => ({
          workspaces: [
            ...state.workspaces,
            {
              id,
              ...input,
              tabs: [],
              activeTabId: null,
              splitTabId: null,
              notes: "",
              createdAt: new Date().toISOString(),
            },
          ],
          activeWorkspaceId: id,
        }));
        return id;
      },
      importWorkspace: (workspace) =>
        set((state) => ({ workspaces: [...state.workspaces, workspace] })),
      renameWorkspace: (workspaceId, name) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            name,
          })),
        })),
      moveWorkspace: (workspaceId, topicId) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            topicId,
          })),
        })),
      removeWorkspace: (workspaceId) =>
        set((state) => ({
          workspaces: state.workspaces.filter((workspace) => workspace.id !== workspaceId),
          activeWorkspaceId:
            state.activeWorkspaceId === workspaceId ? null : state.activeWorkspaceId,
        })),
      setWorkspaceArchived: (workspaceId, archived) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            archivedAt: archived ? new Date().toISOString() : null,
          })),
          activeWorkspaceId:
            archived && state.activeWorkspaceId === workspaceId ? null : state.activeWorkspaceId,
        })),
      setActiveWorkspace: (workspaceId) => set({ activeWorkspaceId: workspaceId }),
      setNotes: (workspaceId, notes) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            notes,
          })),
        })),

      setShareNotes: (workspaceId, shareNotes) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            shareNotes,
          })),
        })),

      addTab: (workspaceId, tab, options) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            tabs: [...workspace.tabs, tab],
            activeTabId: options?.activate === false ? workspace.activeTabId : tab.id,
          })),
        })),
      updateTab: (workspaceId, tabId, patch) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            tabs: workspace.tabs.map((tab) =>
              tab.id === tabId ? ({ ...tab, ...patch, kind: tab.kind } as CockpitTab) : tab,
            ),
          })),
        })),
      removeTab: (workspaceId, tabId) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => {
            const index = workspace.tabs.findIndex((tab) => tab.id === tabId);
            const tabs = workspace.tabs.filter((tab) => tab.id !== tabId);
            const activeTabId =
              workspace.activeTabId === tabId
                ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null)
                : workspace.activeTabId;
            return {
              ...workspace,
              tabs,
              activeTabId,
              splitTabId:
                workspace.splitTabId === tabId || workspace.splitTabId === activeTabId
                  ? null
                  : workspace.splitTabId,
            };
          }),
        })),
      setActiveTab: (workspaceId, tabId) =>
        set((state) => ({
          activeWorkspaceId: workspaceId,
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            activeTabId: tabId,
            splitTabId: workspace.splitTabId === tabId ? null : workspace.splitTabId,
          })),
        })),
      moveTab: (workspaceId, tabId, toIndex) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => {
            const tab = workspace.tabs.find((candidate) => candidate.id === tabId);
            if (!tab) return workspace;
            const rest = workspace.tabs.filter((candidate) => candidate.id !== tabId);
            const index = Math.max(0, Math.min(toIndex, rest.length));
            return { ...workspace, tabs: [...rest.slice(0, index), tab, ...rest.slice(index)] };
          }),
        })),
      setSplitTab: (workspaceId, tabId) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) => ({
            ...workspace,
            splitTabId: tabId === workspace.activeTabId ? null : tabId,
          })),
        })),

      toggleTool: (tool) =>
        set((state) => ({ activeTool: state.activeTool === tool ? null : tool })),
      setActiveTool: (tool) => set({ activeTool: tool }),
      setToolPanelWidth: (width) =>
        set({ toolPanelWidth: Math.round(Math.min(900, Math.max(260, width))) }),
      setHerdrImportOffered: () => set({ herdrImportOffered: true }),
      setDefaultThemeApplied: () => set({ defaultThemeApplied: true }),
      setSplitWidth: (width) =>
        set({ splitWidth: Math.round(Math.min(1400, Math.max(280, width))) }),
      setPhaseRailCollapsed: (collapsed) => set({ phaseRailCollapsed: collapsed }),
      setLayoutStyle: (style) => set({ layoutStyle: style }),
    }),
    {
      name: "codepit:cockpit:v1",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);

/** index.css draws the layout from this attribute; index.html sets it before the first paint. */
function applyLayoutStyle(style: CockpitLayoutStyle) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.cockpitLayout = style;
}
applyLayoutStyle(useCockpitStore.getState().layoutStyle);
useCockpitStore.subscribe((state, previous) => {
  if (state.layoutStyle !== previous.layoutStyle) applyLayoutStyle(state.layoutStyle);
});

export function readCockpitState() {
  return useCockpitStore.getState();
}

/** The workspace and tab that hold this thread, if any workspace does. */
export function findAgentTab(
  workspaces: ReadonlyArray<CockpitWorkspace>,
  match: { readonly threadId?: string | null; readonly draftId?: string | null },
): { workspace: CockpitWorkspace; tab: CockpitAgentTab } | null {
  for (const workspace of workspaces) {
    for (const tab of workspace.tabs) {
      if (tab.kind !== "agent") continue;
      if (
        (match.threadId != null && tab.threadId === match.threadId) ||
        (match.draftId != null && tab.draftId === match.draftId)
      ) {
        return { workspace, tab };
      }
    }
  }
  return null;
}

/** Owner key the server keys a workspace's terminals by; no thread has it. */
export function workspaceTerminalOwnerId(workspaceId: string): string {
  return `cockpit-${workspaceId}`;
}
