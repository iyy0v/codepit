import { assert, it } from "@effect/vitest";

import { readRows } from "./readRows";

it("reads CSV", () => {
  assert.deepEqual(readRows("a.csv", '\uFEFFid;name\r\n1;"a;b"\r\n2;\r\n', false), {
    columns: ["id", "name"],
    rows: [
      ["1", "a;b"],
      ["2", ""],
    ],
  });
  assert.throws(() => readRows("a.csv", "a,b\n1\n", false), /Row 2 has 1/);
});

it("reads JSON lists and lines", () => {
  assert.deepEqual(readRows("a.json", '[{"a":1},{"b":{"c":null},"a":"x"}]', false), {
    columns: ["a", "b"],
    rows: [
      ["1", null],
      ["x", '{"c":null}'],
    ],
  });
  assert.deepEqual(readRows("a.json", '[{"a":9007199254740993,"b":{"c":1.10}}]', false).rows, [
    ["9007199254740993", '{"c":1.10}'],
  ]);
  assert.lengthOf(readRows("a.jsonl", '{"a":1}\n{"a":2}\n', true).rows, 2);
  assert.throws(() => readRows("a.json", "[1]", false), /list of objects/);
});
