import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  moveTab,
  moveTopic,
  moveWorkspace,
  orderedTools,
  sidebarRows,
  withoutTopic,
} from "./codepitMoves";
import {
  terminalOwnerId,
  type CodepitTerminalTab,
  type CodepitTopic,
  type CodepitWorkspace,
} from "./codepitStore";

const terminal = (id: string): CodepitTerminalTab => ({
  id,
  kind: "terminal",
  terminalId: `term-${id}`,
  title: id,
});

const workspace = (
  id: string,
  tabIds: ReadonlyArray<string> = [],
  patch: Partial<CodepitWorkspace> = {},
): CodepitWorkspace => ({
  id,
  name: id,
  topicId: null,
  environmentId: "local" as EnvironmentId,
  projectId: null,
  cwd: `/${id}`,
  tabs: tabIds.map(terminal),
  activeTabId: tabIds[0] ?? null,
  splitTabId: null,
  notes: "",
  createdAt: "",
  ...patch,
});

const topic = (id: string): CodepitTopic => ({ id, name: id, collapsed: false });

describe("moveTab", () => {
  it("keeps a moved terminal on its running shell and folder, however often it moves", () => {
    const start = [
      workspace("a", ["one", "two"], { splitTabId: "two" }),
      workspace("b"),
      workspace("c"),
    ];
    const once = moveTab(start, "one", "b", null);
    const [a, , c] = moveTab(once, "one", "c", null);
    const moved = c!.tabs[0] as CodepitTerminalTab;
    expect(terminalOwnerId(c!, moved)).toBe(terminalOwnerId(start[0]!));
    expect(moved.cwd).toBe("/a");
    expect(c!.activeTabId).toBe("one");
    // "two" became a's active tab, so it can't also be the one beside it.
    expect(a).toMatchObject({ activeTabId: "two", splitTabId: null });
  });

  it("reorders within a workspace in both directions", () => {
    const order = (beside: Parameters<typeof moveTab>[3], tabId: string) =>
      moveTab([workspace("a", ["1", "2", "3"])], tabId, "a", beside)[0]!.tabs.map((tab) => tab.id);
    expect(order({ id: "3", place: "after" }, "1")).toEqual(["2", "3", "1"]);
    expect(order({ id: "1", place: "before" }, "3")).toEqual(["3", "1", "2"]);
  });

  it("leaves a terminal where it is when the other workspace is on another machine", () => {
    const start = [
      workspace("a", ["one"]),
      workspace("b", [], { environmentId: "remote" as EnvironmentId }),
    ];
    expect(moveTab(start, "one", "b", null)).toBe(start);
  });
});

it("moves a workspace into the topic of the one it lands beside", () => {
  const start = [
    workspace("a"),
    workspace("b", [], { topicId: "t" }),
    workspace("c", [], { topicId: "t" }),
  ];
  const layout = { topics: [topic("t")], workspaces: start, sidebarOrder: [] };
  const moved = moveWorkspace(layout, "a", "t", { id: "b", place: "after" });
  expect(moved.workspaces.map((each) => [each.id, each.topicId])).toEqual([
    ["b", "t"],
    ["a", "t"],
    ["c", "t"],
  ]);
});

it("lists topics and loose workspaces in one order", () => {
  const start = {
    topics: [topic("t"), topic("u")],
    workspaces: [workspace("a"), workspace("b"), workspace("c", [], { topicId: "t" })],
    sidebarOrder: [],
  };
  expect(sidebarRows(start)).toEqual(["a", "b", "t", "u"]);
  const between = moveTopic(start, "t", { id: "a", place: "after" });
  expect(sidebarRows(between)).toEqual(["a", "t", "b", "u"]);
  const last = moveWorkspace(between, "a", null, { id: "u", place: "after" });
  expect(sidebarRows(last)).toEqual(["t", "b", "u", "a"]);
  const out = moveWorkspace(last, "c", null, { id: "t", place: "before" });
  expect(sidebarRows(out)).toEqual(["c", "t", "b", "u", "a"]);
  expect(sidebarRows(withoutTopic(last, "t"))).toEqual(["c", "b", "u", "a"]);
  const added = { ...last, workspaces: [...last.workspaces, workspace("new")] };
  expect(sidebarRows(added)).toEqual(["t", "b", "u", "a", "new"]);
});

it("keeps the arranged rail when a tool is added to it or gone from it", () => {
  const arranged = ["vpn", "files", "themes"] as const;
  expect(orderedTools(["files", "git", "vpn", "usage"], arranged)).toEqual([
    "vpn",
    "usage",
    "files",
    "git",
  ]);
  expect(orderedTools(["files", "git"], [])).toEqual(["files", "git"]);
});
