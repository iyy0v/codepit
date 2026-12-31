import type { CodepitTab, CodepitToolId, CodepitTopic, CodepitWorkspace } from "./codepitStore";

/** The row something lands next to. */
export interface Beside {
  readonly id: string;
  readonly place: "before" | "after";
}

/** Puts `item` next to a row, or last when that row is gone. */
function insertBeside<Item extends { readonly id: string }>(
  items: ReadonlyArray<Item>,
  item: Item,
  beside: Beside | null,
): ReadonlyArray<Item> {
  const index = beside === null ? -1 : items.findIndex((candidate) => candidate.id === beside.id);
  if (beside === null || index === -1) return [...items, item];
  return items.toSpliced(beside.place === "after" ? index + 1 : index, 0, item);
}

/** The rail's tools as the user arranged them; ones they never saw sit at their built-in place. */
export function orderedTools(
  all: ReadonlyArray<CodepitToolId>,
  saved: ReadonlyArray<CodepitToolId>,
): ReadonlyArray<CodepitToolId> {
  const order = [...new Set(saved)].filter((id) => all.includes(id));
  for (const [index, id] of all.entries()) {
    if (order.includes(id)) continue;
    const previous = all[index - 1];
    order.splice(previous === undefined ? 0 : order.indexOf(previous) + 1, 0, id);
  }
  return order;
}

export function moveTool(
  order: ReadonlyArray<CodepitToolId>,
  tool: CodepitToolId,
  beside: Beside,
): ReadonlyArray<CodepitToolId> {
  if (beside.id === tool) return order;
  const rest = order.filter((id) => id !== tool).map((id) => ({ id }));
  return insertBeside(rest, { id: tool }, beside).map(({ id }) => id);
}

/** What the sidebar lists: topics and loose workspaces share one order, `sidebarOrder`. */
export interface SidebarLayout {
  readonly topics: ReadonlyArray<CodepitTopic>;
  readonly workspaces: ReadonlyArray<CodepitWorkspace>;
  readonly sidebarOrder: ReadonlyArray<string>;
}

/** Ids of the topics and loose workspaces from top to bottom; ones never arranged come last. */
export function sidebarRows(layout: SidebarLayout): ReadonlyArray<string> {
  const all = new Set([
    ...layout.workspaces.filter(({ topicId }) => topicId === null).map(({ id }) => id),
    ...layout.topics.map(({ id }) => id),
  ]);
  return [...new Set([...layout.sidebarOrder.filter((id) => all.has(id)), ...all])];
}

function placeRow(layout: SidebarLayout, id: string, beside: Beside | null) {
  const rest = sidebarRows(layout).filter((row) => row !== id);
  return insertBeside(
    rest.map((row) => ({ id: row })),
    { id },
    beside,
  ).map((row) => row.id);
}

export function moveTopic(layout: SidebarLayout, topicId: string, beside: Beside): SidebarLayout {
  if (beside.id === topicId || !layout.topics.some(({ id }) => id === topicId)) return layout;
  const sidebarOrder = placeRow(layout, topicId, beside);
  return {
    workspaces: layout.workspaces,
    // Menus list the topics in this order.
    topics: layout.topics.toSorted(
      (a, b) => sidebarOrder.indexOf(a.id) - sidebarOrder.indexOf(b.id),
    ),
    sidebarOrder,
  };
}

/** Removes a topic; its workspaces take its place in the sidebar. */
export function withoutTopic(layout: SidebarLayout, topicId: string): SidebarLayout {
  const members = layout.workspaces.filter((workspace) => workspace.topicId === topicId);
  return {
    topics: layout.topics.filter((topic) => topic.id !== topicId),
    workspaces: layout.workspaces.map((workspace) =>
      workspace.topicId === topicId ? { ...workspace, topicId: null } : workspace,
    ),
    sidebarOrder: sidebarRows(layout).flatMap((id) =>
      id === topicId ? members.map((workspace) => workspace.id) : [id],
    ),
  };
}

/** The workspace without one tab; the tab that takes its place becomes the active one. */
export function withoutTab(workspace: CodepitWorkspace, tabId: string): CodepitWorkspace {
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
}

/** Terminal and database tabs live on their workspace's machine; a chat knows its own. */
export function canMoveTab(tab: CodepitTab, from: CodepitWorkspace, to: CodepitWorkspace): boolean {
  return tab.kind === "agent" || from.environmentId === to.environmentId;
}

/**
 * Topics show their workspaces in list order. Outside every topic, the workspace goes in the
 * sidebar's own order, where `beside` can be a topic too.
 */
export function moveWorkspace(
  layout: SidebarLayout,
  workspaceId: string,
  topicId: string | null,
  beside: Beside | null,
): SidebarLayout {
  const { topics, workspaces } = layout;
  const workspace = workspaces.find((candidate) => candidate.id === workspaceId);
  if (!workspace || beside?.id === workspaceId) return layout;
  if (beside === null && workspace.topicId === topicId) return layout;
  const moved = { ...workspace, topicId };
  if (topicId === null) {
    return {
      topics,
      workspaces: workspaces.map((candidate) => (candidate === workspace ? moved : candidate)),
      sidebarOrder: placeRow(layout, workspaceId, beside),
    };
  }
  const rest = workspaces.filter((candidate) => candidate !== workspace);
  return {
    topics,
    workspaces: insertBeside(rest, moved, beside),
    sidebarOrder: sidebarRows(layout).filter((id) => id !== workspaceId),
  };
}

export function moveTab(
  workspaces: ReadonlyArray<CodepitWorkspace>,
  tabId: string,
  toWorkspaceId: string,
  beside: Beside | null,
): ReadonlyArray<CodepitWorkspace> {
  const from = workspaces.find((workspace) => workspace.tabs.some((tab) => tab.id === tabId));
  const to = workspaces.find((workspace) => workspace.id === toWorkspaceId);
  const tab = from?.tabs.find((candidate) => candidate.id === tabId);
  if (!from || !to || !tab || beside?.id === tabId || !canMoveTab(tab, from, to)) return workspaces;
  if (from === to) {
    const rest = from.tabs.filter((candidate) => candidate !== tab);
    const tabs = insertBeside(rest, tab, beside);
    return workspaces.map((workspace) => (workspace === from ? { ...from, tabs } : workspace));
  }
  // The server knows a shell by the workspace that started it, and it runs in that one's folder.
  const moved: CodepitTab =
    tab.kind === "terminal"
      ? { ...tab, ownerWorkspaceId: tab.ownerWorkspaceId ?? from.id, cwd: tab.cwd ?? from.cwd }
      : tab;
  return workspaces.map((workspace) => {
    if (workspace === from) return withoutTab(from, tabId);
    if (workspace !== to) return workspace;
    return {
      ...to,
      tabs: insertBeside(to.tabs, moved, beside),
      activeTabId: to.activeTabId ?? tabId,
    };
  });
}
