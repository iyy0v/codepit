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

export function moveTopic(
  topics: ReadonlyArray<CodepitTopic>,
  topicId: string,
  beside: Beside,
): ReadonlyArray<CodepitTopic> {
  const topic = topics.find((candidate) => candidate.id === topicId);
  if (!topic || beside.id === topicId) return topics;
  return insertBeside(
    topics.filter((candidate) => candidate !== topic),
    topic,
    beside,
  );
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

/** Topics show their workspaces in list order, so one list holds the order of every topic. */
export function moveWorkspace(
  workspaces: ReadonlyArray<CodepitWorkspace>,
  workspaceId: string,
  topicId: string | null,
  beside: Beside | null,
): ReadonlyArray<CodepitWorkspace> {
  const workspace = workspaces.find((candidate) => candidate.id === workspaceId);
  if (!workspace || beside?.id === workspaceId) return workspaces;
  if (beside === null && workspace.topicId === topicId) return workspaces;
  return insertBeside(
    workspaces.filter((candidate) => candidate !== workspace),
    { ...workspace, topicId },
    beside,
  );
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
