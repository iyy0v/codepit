import { ThreadId, type EnvironmentId, type ProjectId } from "@codepit/contracts/baseSchemas";
import type { DatabaseFilter } from "@codepit/contracts/codepitDatabase";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../lib/storage";
import { randomUUID } from "../lib/utils";
import { moveTab, moveTopic, moveWorkspace, withoutTab, type Beside } from "./codepitMoves";

/**
 * Codepit: topics hold workspaces, and a workspace holds tabs. An agent tab is an ordinary
 * thread; a terminal tab is a terminal owned by the workspace itself. Kept on this device only.
 */

export interface CodepitAgentTab {
  readonly id: string;
  readonly kind: "agent";
  readonly environmentId: EnvironmentId;
  /** Allocated with the draft, so it is the server thread's id once the draft is sent. */
  readonly threadId: ThreadId;
  /** Set until the draft is sent; the tab then opens the server thread. */
  readonly draftId: string | null;
  /** A name given before the chat was sent; the thread's own title takes over from then on. */
  readonly title?: string | undefined;
}

export interface CodepitTerminalTab {
  readonly id: string;
  readonly kind: "terminal";
  readonly terminalId: string;
  /** The workspace that started the shell, once the tab moved out of it. */
  readonly ownerWorkspaceId?: string | undefined;
  readonly title: string;
  /** Typed into the shell once, when the terminal first opens (from a template). */
  readonly startupCommand?: string | undefined;
  /** Where the shell starts; the workspace folder when unset. */
  readonly cwd?: string | undefined;
  /** Set when `cwd` is a branch's own folder: the branch it was opened for. */
  readonly branch?: string | undefined;
  /** Typed into the shell when Codepit starts and the shell is idle, to bring a dev server back. */
  readonly restoreCommand?: string | undefined;
}

/** What a database tab shows. */
export type DatabaseView =
  | {
      readonly kind: "table";
      readonly schema: string;
      readonly name: string;
      readonly filters?: ReadonlyArray<DatabaseFilter> | undefined;
    }
  | { readonly kind: "collection"; readonly schema: string; readonly name: string }
  | { readonly kind: "query"; readonly queryId?: string | undefined }
  | { readonly kind: "keys" | "diagram" | "activity" | "backups" | "compare" };

export interface CodepitDatabaseTab {
  readonly id: string;
  readonly kind: "database";
  readonly title: string;
  readonly connectionId: string;
  readonly view: DatabaseView;
  /** What is written in a query tab. */
  readonly text?: string | undefined;
}

export type CodepitTab = CodepitAgentTab | CodepitTerminalTab | CodepitDatabaseTab;

/** What a chat does when another agent is already working in the main folder. */
export type SharedFolderRule = "ask" | "separate" | "share";

/** Classic: edge-to-edge panes. Cards: every region floats as a rounded card. */
export type CodepitLayoutStyle = "classic" | "cards";

export type CodepitToolId =
  | "files"
  | "git"
  | "repos"
  | "servers"
  | "docker"
  | "databases"
  | "email"
  | "vpn"
  | "notes"
  | "usage"
  | "themes";

export type CodepitNotesScope = "global" | "workspace";

export interface CodepitWorkspace {
  readonly id: string;
  readonly name: string;
  readonly topicId: string | null;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly cwd: string;
  readonly tabs: ReadonlyArray<CodepitTab>;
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

export interface CodepitTopic {
  readonly id: string;
  readonly name: string;
  readonly collapsed: boolean;
}

interface CodepitState {
  readonly topics: ReadonlyArray<CodepitTopic>;
  readonly workspaces: ReadonlyArray<CodepitWorkspace>;
  readonly activeWorkspaceId: string | null;
  /** The tool shown in the right panel; null when the panel is closed. */
  readonly activeTool: CodepitToolId | null;
  readonly toolPanelWidth: number;
  /** The rail as the user arranged it; empty until they do. */
  readonly toolOrder: ReadonlyArray<CodepitToolId>;
  /** The herdr import runs by itself once; later runs come from the menu. */
  readonly herdrImportOffered: boolean;
  /** Notes shown in every workspace. */
  readonly globalNotes: string;
  /** New agent chats in any workspace start with the global notes in their prompt. */
  readonly shareGlobalNotes: boolean;
  /** The notes tab last picked. */
  readonly notesScope: CodepitNotesScope;
  /** The databases tab last picked: the workspace's project, or every project's. */
  readonly databasesScope: CodepitNotesScope;
  /** Codepit applied its default theme once; later choices are the user's own. */
  readonly defaultThemeApplied: boolean;
  readonly splitWidth: number;
  /** The phase list beside a chat is folded into a thin strip. */
  readonly phaseRailCollapsed: boolean;
  /** The plan file picked for a chat, by thread key; null shows none. Others are found by themselves. */
  readonly planByThread: Readonly<Record<string, string | null>>;
  /** What each phase's session is told, besides which phase it is; null keeps the default. */
  readonly phaseInstructions: string | null;
  readonly layoutStyle: CodepitLayoutStyle;
  readonly sharedFolderRule: SharedFolderRule;

  readonly addTopic: (name: string) => string;
  readonly renameTopic: (topicId: string, name: string) => void;
  readonly removeTopic: (topicId: string) => void;
  readonly toggleTopic: (topicId: string) => void;
  readonly moveTopic: (topicId: string, beside: Beside) => void;

  readonly addWorkspace: (input: {
    readonly name: string;
    readonly topicId: string | null;
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId | null;
    readonly cwd: string;
    readonly origin?: string;
  }) => string;
  /** Adds a whole workspace at once (imports), without making it active. */
  readonly importWorkspace: (workspace: CodepitWorkspace) => void;
  readonly renameWorkspace: (workspaceId: string, name: string) => void;
  /** Puts the workspace in a topic, next to another workspace or last. */
  readonly moveWorkspace: (
    workspaceId: string,
    topicId: string | null,
    beside?: Beside | null,
  ) => void;
  readonly removeWorkspace: (workspaceId: string) => void;
  readonly setWorkspaceArchived: (workspaceId: string, archived: boolean) => void;
  readonly setActiveWorkspace: (workspaceId: string | null) => void;
  readonly setNotes: (workspaceId: string, notes: string) => void;
  readonly setGlobalNotes: (notes: string) => void;
  readonly setShareGlobalNotes: (share: boolean) => void;
  readonly setNotesScope: (scope: CodepitNotesScope) => void;
  readonly setDatabasesScope: (scope: CodepitNotesScope) => void;
  readonly setShareNotes: (workspaceId: string, shareNotes: boolean) => void;

  readonly addTab: (workspaceId: string, tab: CodepitTab, options?: { activate?: boolean }) => void;
  readonly updateTab: (workspaceId: string, tabId: string, patch: Partial<CodepitTab>) => void;
  readonly removeTab: (workspaceId: string, tabId: string) => void;
  readonly setActiveTab: (workspaceId: string, tabId: string) => void;
  /** Puts the tab in a workspace, its own or another, next to another tab or last. */
  readonly moveTab: (tabId: string, toWorkspaceId: string, beside?: Beside | null) => void;
  readonly setSplitTab: (workspaceId: string, tabId: string | null) => void;

  /** Opens the tool, or closes the panel when it already shows that tool. */
  readonly toggleTool: (tool: CodepitToolId) => void;
  readonly setActiveTool: (tool: CodepitToolId | null) => void;
  readonly setToolPanelWidth: (width: number) => void;
  readonly setToolOrder: (order: ReadonlyArray<CodepitToolId>) => void;
  readonly setHerdrImportOffered: () => void;
  readonly setDefaultThemeApplied: () => void;
  readonly setSplitWidth: (width: number) => void;
  readonly setPhaseRailCollapsed: (collapsed: boolean) => void;
  /** `undefined` goes back to the plan the chat works on. */
  readonly setThreadPlan: (threadKey: string, path: string | null | undefined) => void;
  readonly setPhaseInstructions: (text: string | null) => void;
  readonly setLayoutStyle: (style: CodepitLayoutStyle) => void;
  readonly setSharedFolderRule: (rule: SharedFolderRule) => void;
}

const MAX_PICKED_PLANS = 200;

const mapWorkspace = (
  workspaces: ReadonlyArray<CodepitWorkspace>,
  workspaceId: string,
  update: (workspace: CodepitWorkspace) => CodepitWorkspace,
) => workspaces.map((workspace) => (workspace.id === workspaceId ? update(workspace) : workspace));

export const useCodepitStore = create<CodepitState>()(
  persist(
    (set) => ({
      topics: [],
      workspaces: [],
      activeWorkspaceId: null,
      activeTool: null,
      toolPanelWidth: 360,
      toolOrder: [],
      herdrImportOffered: false,
      globalNotes: "",
      shareGlobalNotes: false,
      notesScope: "workspace",
      databasesScope: "workspace",
      defaultThemeApplied: false,
      splitWidth: 560,
      phaseRailCollapsed: false,
      planByThread: {},
      phaseInstructions: null,
      layoutStyle: "classic",
      sharedFolderRule: "ask",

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
      moveTopic: (topicId, beside) =>
        set((state) => ({ topics: moveTopic(state.topics, topicId, beside) })),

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
      moveWorkspace: (workspaceId, topicId, beside = null) =>
        set((state) => ({
          workspaces: moveWorkspace(state.workspaces, workspaceId, topicId, beside),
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

      setGlobalNotes: (globalNotes) => set({ globalNotes }),
      setShareGlobalNotes: (shareGlobalNotes) => set({ shareGlobalNotes }),
      setNotesScope: (notesScope) => set({ notesScope }),
      setDatabasesScope: (databasesScope) => set({ databasesScope }),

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
              tab.id === tabId ? ({ ...tab, ...patch, kind: tab.kind } as CodepitTab) : tab,
            ),
          })),
        })),
      removeTab: (workspaceId, tabId) =>
        set((state) => ({
          workspaces: mapWorkspace(state.workspaces, workspaceId, (workspace) =>
            withoutTab(workspace, tabId),
          ),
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
      moveTab: (tabId, toWorkspaceId, beside = null) =>
        set((state) => ({ workspaces: moveTab(state.workspaces, tabId, toWorkspaceId, beside) })),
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
      setToolOrder: (toolOrder) => set({ toolOrder }),
      setHerdrImportOffered: () => set({ herdrImportOffered: true }),
      setDefaultThemeApplied: () => set({ defaultThemeApplied: true }),
      setSplitWidth: (width) =>
        set({ splitWidth: Math.round(Math.min(1400, Math.max(280, width))) }),
      setPhaseRailCollapsed: (collapsed) => set({ phaseRailCollapsed: collapsed }),
      setThreadPlan: (threadKey, path) =>
        set((state) => {
          const { [threadKey]: _previous, ...others } = state.planByThread;
          // Newest last, so the limit forgets the chats picked for longest ago.
          const kept = Object.entries(others).slice(-(MAX_PICKED_PLANS - 1));
          return {
            planByThread: Object.fromEntries(
              path === undefined ? kept : [...kept, [threadKey, path]],
            ),
          };
        }),
      setPhaseInstructions: (text) => set({ phaseInstructions: text }),
      setLayoutStyle: (style) => set({ layoutStyle: style }),
      setSharedFolderRule: (rule) => set({ sharedFolderRule: rule }),
    }),
    {
      name: "codepit:codepit:v1",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);

/** index.css draws the layout from this attribute; index.html sets it before the first paint. */
function applyLayoutStyle(style: CodepitLayoutStyle) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.codepitLayout = style;
}
applyLayoutStyle(useCodepitStore.getState().layoutStyle);
useCodepitStore.subscribe((state, previous) => {
  if (state.layoutStyle !== previous.layoutStyle) applyLayoutStyle(state.layoutStyle);
});

export function readCodepitState() {
  return useCodepitStore.getState();
}

/** The workspace and tab that hold this thread, if any workspace does. */
export function findAgentTab(
  workspaces: ReadonlyArray<CodepitWorkspace>,
  match: { readonly threadId?: string | null; readonly draftId?: string | null },
): { workspace: CodepitWorkspace; tab: CodepitAgentTab } | null {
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

/**
 * An empty unsent chat is reused for the next new one, unless it was given a branch: its tab
 * then stays as it is, so chats on several branches can be opened one after another.
 */
export function keepsUnsentChat(
  draftId: string,
  draft: {
    readonly worktreePath: string | null;
    readonly envMode: string;
    readonly workspaceExplicit?: boolean | undefined;
  },
): boolean {
  return (
    (draft.worktreePath !== null ||
      (draft.envMode === "worktree" && draft.workspaceExplicit === true)) &&
    findAgentTab(readCodepitState().workspaces, { draftId }) !== null
  );
}

/** Owner key the server keys a workspace's terminals by; no thread has it. */
export function terminalOwnerId(
  workspace: Pick<CodepitWorkspace, "id">,
  tab?: CodepitTerminalTab,
): ThreadId {
  return ThreadId.make(`codepit-${tab?.ownerWorkspaceId ?? workspace.id}`);
}
