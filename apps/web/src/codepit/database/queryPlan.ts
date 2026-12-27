/** One step of what `EXPLAIN (FORMAT JSON)` answers, as a row of a tree. */
export interface PlanStep {
  readonly depth: number;
  readonly title: string;
  readonly on: string | null;
  readonly detail: ReadonlyArray<string>;
  readonly expectedRows: number;
  /** Only when the query really ran. */
  readonly rows: number | null;
  readonly loops: number;
  /** Milliseconds, or cost when it didn't run, without the steps under it. */
  readonly own: number;
  readonly share: number;
  readonly warnings: ReadonlyArray<string>;
}
export interface QueryPlan {
  readonly ran: boolean;
  readonly planningMs: number | null;
  readonly totalMs: number | null;
  readonly steps: ReadonlyArray<PlanStep>;
}

type Node = Readonly<Record<string, unknown>>;
const DETAILS = [
  "Index Cond",
  "Recheck Cond",
  "Hash Cond",
  "Merge Cond",
  "Join Filter",
  "Filter",
  "Sort Key",
  "Group Key",
  "Sort Method",
];
const count = (value: number) => new Intl.NumberFormat("en").format(Math.round(value));

export function readPlan(text: string): QueryPlan | null {
  let root: Node;
  try {
    root = (JSON.parse(text) as ReadonlyArray<Node>)[0]!;
  } catch {
    return null;
  }
  const top = root.Plan as Node | undefined;
  if (top === undefined) return null;
  const ran = "Actual Total Time" in top;
  const number = (node: Node, key: string) => Number(node[key] ?? 0);
  // Times are per loop, and parallel workers each count as one.
  const spent = (node: Node) =>
    ran
      ? number(node, "Actual Total Time") * number(node, "Actual Loops")
      : number(node, "Total Cost");
  const whole = spent(top) || 1;

  const steps: PlanStep[] = [];
  /** Under a LIMIT, steps stop as soon as there are enough rows. */
  const visit = (node: Node, depth: number, limited: boolean) => {
    const children = (node.Plans ?? []) as ReadonlyArray<Node>;
    const own = Math.max(0, spent(node) - children.reduce((sum, child) => sum + spent(child), 0));
    const loops = ran ? number(node, "Actual Loops") : 1;
    const rows = ran ? number(node, "Actual Rows") * loops : null;
    const expectedRows = number(node, "Plan Rows") * Math.max(1, loops);
    const removed = number(node, "Rows Removed by Filter") * Math.max(1, loops);
    const warnings: string[] = [];
    if (ran && loops === 0) warnings.push("Never ran");
    if (rows !== null && loops > 0) {
      const off = Math.max(rows, 1) / Math.max(expectedRows, 1);
      if ((off >= 10 || (off <= 0.1 && !limited)) && Math.max(rows, expectedRows) >= 100) {
        warnings.push(
          `Expected ${count(expectedRows)} rows and got ${count(rows)}. Running ANALYZE on the table may help.`,
        );
      }
    }
    if (node["Node Type"] === "Seq Scan" && removed >= 10_000 && removed > (rows ?? 0) * 10) {
      warnings.push(`Read and threw away ${count(removed)} rows. An index could avoid that.`);
    }
    if (/external/i.test(String(node["Sort Method"] ?? ""))) {
      warnings.push("Sorted on disk, because it didn't fit in work_mem.");
    }
    if (number(node, "Hash Batches") > 1) warnings.push("The hash didn't fit in work_mem.");
    const join = node["Join Type"];
    steps.push({
      depth,
      title: `${String(node["Node Type"])}${join !== undefined && join !== "Inner" ? ` (${String(join)})` : ""}`,
      on:
        [node["Relation Name"] ?? node["CTE Name"] ?? node["Function Name"], node["Index Name"]]
          .filter((name) => name !== undefined)
          .join(" · ") || null,
      detail: DETAILS.flatMap((key) => {
        const value = node[key];
        if (value === undefined) return [];
        return [`${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`];
      }),
      expectedRows,
      rows,
      loops,
      own,
      share: Math.min(1, own / whole),
      warnings,
    });
    const stops = limited || node["Node Type"] === "Limit";
    for (const child of children) visit(child, depth + 1, stops);
  };
  visit(top, 0, false);
  return {
    ran,
    planningMs: root["Planning Time"] === undefined ? null : number(root, "Planning Time"),
    totalMs: root["Execution Time"] === undefined ? null : number(root, "Execution Time"),
    steps,
  };
}
