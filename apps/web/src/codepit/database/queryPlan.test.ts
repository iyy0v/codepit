import { assert, it } from "@effect/vitest";

import { readPlan } from "./queryPlan";

it("finds where a query spends its time", () => {
  const plan = readPlan(
    JSON.stringify([
      {
        "Planning Time": 0.2,
        "Execution Time": 101,
        Plan: {
          "Node Type": "Hash Join",
          "Join Type": "Left",
          "Actual Total Time": 100,
          "Actual Loops": 1,
          "Actual Rows": 5,
          "Plan Rows": 6,
          Plans: [
            {
              "Node Type": "Seq Scan",
              "Relation Name": "orders",
              Filter: "(a = 1)",
              "Actual Total Time": 40,
              "Actual Loops": 2,
              "Actual Rows": 2,
              "Plan Rows": 5000,
              "Rows Removed by Filter": 100000,
            },
          ],
        },
      },
    ]),
  )!;
  assert.isTrue(plan.ran);
  assert.deepEqual(
    plan.steps.map(({ title, own, share, depth }) => ({ title, own, share, depth })),
    [
      { title: "Hash Join (Left)", own: 20, share: 0.2, depth: 0 },
      { title: "Seq Scan", own: 80, share: 0.8, depth: 1 },
    ],
  );
  assert.lengthOf(plan.steps[1]!.warnings, 2);
});

it("reads a plan that didn't run", () => {
  const plan = readPlan('[{"Plan":{"Node Type":"Result","Total Cost":0.01,"Plan Rows":1}}]')!;
  assert.isFalse(plan.ran);
  assert.isNull(plan.steps[0]!.rows);
  assert.isNull(readPlan("nope"));
});
