import type { PlanNode, PlanTree } from "./planDocument.ts";

/** Sent with every phase unless the user wrote their own. */
export const DEFAULT_PHASE_INSTRUCTIONS = `1. Read the plan, then the phase's file and the files it links to. Read the "Handoff" section of the finished phases listed above. This session starts without the conversation that wrote the plan, so look in the code for whatever the files leave open.
2. Do this phase only, with everything nested under it. Tasks already ticked are done: go on from the first one that isn't.
3. Tick each task in its file as soon as it is done (\`- [ ]\` becomes \`- [x]\`), and update any status the plan keeps for this phase. If the phase has no checkboxes, write \`**Status:** done\` under its title when it is finished. The next phase starts only once everything in this one is marked done, so never mark something that isn't.
4. Before you finish, check your work the way the plan or the project asks for.
5. End by adding a short \`## Handoff\` section to the phase's file: what changed, what you decided and why, and what the next phase needs to know. Use plain bullets there, not checkboxes.
6. If you can't go on without an answer, or the plan turns out to be wrong, stop and ask instead of guessing.`;

const PHASE_FILE_CONTENTS = `- the goal, in a sentence or two
- the files and code it touches
- the decisions already made that affect it, with the reasons
- its tasks as checkboxes (\`- [ ]\`), in the order to do them
- how to check that it is done
- what it needs from earlier phases`;

/** Ends where the user says what the plan is for. */
export const NEW_PLAN_PROMPT = `Write a plan for the work described at the end, then stop. Don't start on the work itself: I run the phases when I want, each in a new session, by an agent that sees only the plan's files and not this conversation.

Look at the code first, and ask me before you write the plan if something important is unclear.

Put the plan in a new folder of its own, where this project keeps its plans, or else under docs/plans. Its README is the main plan: a title, a short summary, and a table with the number, name and link of each phase. Each phase gets a file beside it, small enough to finish in one session. If a phase has distinct stages, give each stage a file too, in a folder named after the phase, and link them from the phase's file as a numbered list under a "Stages" heading instead of repeating their tasks there.

In each file that has tasks, write:
${PHASE_FILE_CONTENTS}

When the files are written, tell me in a few lines what the phases are, and stop.

What I want:
`;

/** For the agent that wrote the plan, while it still knows what the files leave out. */
export const preparePlanPrompt = (planPath: string) =>
  `Prepare the plan in ${planPath} so that each phase can be done in a new session, by an agent that sees only the files and not this conversation.

Give each phase a file of its own if it doesn't have one, linked from the main plan. In each phase's file, make sure there is:
${PHASE_FILE_CONTENTS}

Replace anything like "as discussed" with what was actually discussed. Keep what is already ticked, and don't start on the work itself.`;

/** The whole plan as one phase, for a plan that has none. */
const wholePlan = (tree: PlanTree): PlanNode => ({
  id: tree.path,
  title: tree.title,
  status:
    tree.nodes.length > 0 && tree.done === tree.nodes.length
      ? "completed"
      : tree.progress > 0
        ? "running"
        : "pending",
  docPath: null,
  docMissing: false,
  sourcePath: tree.path,
  children: tree.nodes,
  done: tree.done,
  total: tree.nodes.length,
});

/** Whether a node is worth a session: a phase or a group of tasks, not a single checkbox. */
export const isRunnable = (node: PlanNode) => node.children.length > 0 || node.docPath !== null;

/** What running the whole plan runs, one session each: its phases, or all of a flat list at once. */
export const planPhases = (tree: PlanTree): ReadonlyArray<PlanNode> =>
  tree.nodes.some(isRunnable) ? tree.nodes : [wholePlan(tree)];

export function findPlanNode(tree: PlanTree, nodeId: string): PlanNode | null {
  if (nodeId === tree.path) return wholePlan(tree);
  const search = (nodes: ReadonlyArray<PlanNode>): PlanNode | null => {
    for (const node of nodes) {
      if (node.id === nodeId) return node;
      const found = nodeId.startsWith(`${node.id}/`) ? search(node.children) : null;
      if (found !== null) return found;
    }
    return null;
  };
  return search(tree.nodes);
}

/** Whether the first phase is the second one, or is somewhere under it. */
export const isInside = (nodeId: string, outer: string) =>
  nodeId === outer || nodeId.startsWith(`${outer}/`);
/** Whether one of the two phases is, or is inside, the other. */
export const isSameBranch = (left: string, right: string) =>
  isInside(left, right) || isInside(right, left);

const fileOf = (node: PlanNode) => node.docPath ?? node.sourcePath;

export function phasePrompt(tree: PlanTree, node: PlanNode, instructions: string): string {
  if (node.id === tree.path) {
    return `Work through the plan in ${tree.path} in this session.\n\n${instructions}`;
  }
  const before = tree.nodes.findIndex((top) => isSameBranch(top.id, node.id));
  const siblings = tree.nodes[before]?.children ?? [];
  const inner = siblings.findIndex((child) => isSameBranch(child.id, node.id));
  const finished = [
    ...tree.nodes.slice(0, Math.max(before, 0)),
    ...siblings.slice(0, Math.max(inner, 0)),
  ].filter((other) => other.status === "completed" && isRunnable(other));
  return [
    "Work on one phase of a plan in this session.",
    "",
    `- Plan: ${tree.path}`,
    `- Phase: ${node.title}`,
    node.docPath === null
      ? `- It has no file of its own: it is described in ${node.sourcePath}`
      : node.docMissing
        ? `- Its file: ${node.docPath} (not written yet: write it first, from what the plan says)`
        : `- Its file: ${node.docPath}`,
    ...(finished.length === 0
      ? []
      : [
          "- Finished before it:",
          ...finished.map((other) => `  - ${other.title}: ${fileOf(other)}`),
        ]),
    "",
    instructions,
  ].join("\n");
}
