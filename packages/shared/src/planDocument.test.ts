import { describe, expect, it } from "vite-plus/test";

import {
  buildPlanTree,
  commandMarkdownPaths,
  isPlanDocument,
  parsePlanDocument,
  type PlanNode,
  type PlanStep,
} from "./planDocument.ts";

const outline = (nodes: ReadonlyArray<PlanNode>, depth = 0): string[] =>
  nodes.flatMap((node) => [
    `${"  ".repeat(depth)}${{ pending: "○", running: "◐", completed: "●" }[node.status]} ${node.title}`,
    ...outline(node.children, depth + 1),
  ]);

const build = (files: Record<string, string>, steps: ReadonlyArray<PlanStep> = []) => {
  const root = Object.keys(files)[0]!;
  return buildPlanTree(
    root,
    (path) => (files[path] === undefined ? null : parsePlanDocument(files[path])),
    steps,
  )!;
};

const PLAN = {
  "/repo/plan/README.md": `# Checkout plan
| Phase | Name | Doc | Status |
|---|---|---|---|
| 1 | Foundation | [details](phase-1.md) | ✅ Done |
| 2 | Payment API | [details](phase-2.md) | ⬜ |
| 3 | Rollout | [details](phase-3.md) | ⬜ |

## Phase 1: Foundation
Definition of done is in the file ✅ mostly.

## References
- [Old notes](../notes.md)
`,
  "/repo/plan/phase-1.md": "# Phase 1\n[Plan](README.md)\n## Tasks\n- [ ] Forgotten tick\n",
  "/repo/plan/phase-2.md": `# Phase 2
- Next: [Phase 3](phase-3.md)
- [x] Client
- [ ] Endpoints
  - [x] Validation
  - [ ] Idempotency
`,
};

describe("plan documents", () => {
  it("folds phase files into the plan that links them", () => {
    const { tree } = build(PLAN);
    expect(outline(tree.nodes)).toEqual([
      "● Phase 1: Foundation",
      "  ○ Forgotten tick",
      "◐ Phase 2: Payment API",
      "  ● Client",
      "  ◐ Endpoints",
      "    ● Validation",
      "    ○ Idempotency",
      "○ Phase 3: Rollout",
    ]);
    expect(tree.nodes.map((node) => [node.docPath, node.docMissing])).toEqual([
      ["/repo/plan/phase-1.md", false],
      ["/repo/plan/phase-2.md", false],
      ["/repo/plan/phase-3.md", true],
    ]);
    expect([tree.done, tree.nodes[1]!.done, tree.nodes[1]!.total]).toEqual([1, 2, 3]);
  });

  it("follows a phase file that only lists other files with tasks", () => {
    const { tree } = build({
      "/plan/README.md": "- Phase 1: [Catalog](phase-1.md)\n- Phase 2: [Launch](phase-2.md)",
      "/plan/phase-1.md": "# Phase 1\n## Stages\n1. [Search](catalog/search.md)",
      "/plan/catalog/search.md":
        "# Search\n## Parts\n1. [Filters](filters.md)\n2. [Research](research.md)",
      "/plan/catalog/filters.md": "# Filters\n[Up](search.md)\n- [x] Price\n- [ ] Category",
      "/plan/catalog/research.md": "# Research\nWhat other shops do.",
    });
    expect(outline(tree.nodes[0]!.children)).toEqual([
      "◐ Search",
      "  ◐ Filters",
      "    ● Price",
      "    ○ Category",
    ]);
  });

  it("leaves out the other phases a phase says it needs", () => {
    const { tree } = build({
      "/plan/README.md": "- Phase 1: [Store](phase-1.md)\n- Phase 2: [Page](phase-2.md)",
      "/plan/phase-1.md": "# Phase 1\n- [ ] Save",
      "/plan/phase-2.md":
        "# Phase 2\n## Tasks\n- [ ] List\n## Needs from earlier phases\n- [Phase 1](phase-1.md): the store\n- Phase 1: its checks",
    });
    expect(outline(tree.nodes[1]!.children)).toEqual(["○ List"]);
  });

  it("finds the files a command writes after moving to another folder", () => {
    expect(
      commandMarkdownPaths("cat a.md; mkdir -p /w/plan && cd /w/plan\ncat > README.md <<'E'\nE"),
    ).toEqual(["a.md", "/w/plan/README.md"]);
    expect(commandMarkdownPaths('cd docs && cd "my plan" && ls c.md')).toEqual([
      "docs/my plan/c.md",
    ]);
  });

  it("lays the agent's live steps over the phases they name", () => {
    const { tree, otherSteps } = build(PLAN, [
      { id: "a", text: "Phase 3: Rollout", status: "running" },
      { id: "b", text: "Endpoints", status: "completed" },
      { id: "c", text: "Phase 1: Read the code", status: "running" },
    ]);
    expect(tree.nodes[2]!.status).toBe("running");
    expect(tree.nodes[1]!.children[1]!.status).toBe("completed");
    expect(otherSteps.map((step) => step.id)).toEqual(["c"]);
  });

  it("reads phases as headings, boards and Obsidian links", () => {
    const headings = build({
      "/v/a/plan.md":
        "# Plan\n## Context\n- [spec](spec.md)\n## Step 1 — Schema (done)\n## Step 2 — API\n**Status:** in progress\n",
    });
    expect(outline(headings.tree.nodes)).toEqual(["● Step 1 — Schema", "◐ Step 2 — API"]);
    const board = build({
      "/v/a/tasks.md":
        "## In Progress\n- [ ] One [[handoff/one]]\n## Done\n- [ ] Two [[a/two|two]]\n",
    });
    expect(outline(board.tree.nodes)).toEqual(["◐ One one", "● Two two"]);
    expect(board.tree.nodes.map((node) => node.docPath)).toEqual([
      "/v/a/handoff/one.md",
      "/v/a/two.md",
    ]);
  });

  it("does not take a document with a checklist for a plan", () => {
    const readme = parsePlanDocument("# App\n## Setup\n- [ ] Install\n- [ ] Run\n");
    expect(isPlanDocument("/repo/README.md", readme)).toBe(false);
    const plan = parsePlanDocument(PLAN["/repo/plan/README.md"]);
    expect(isPlanDocument("/repo/checkout/README.md", plan)).toBe(true);
  });
});
