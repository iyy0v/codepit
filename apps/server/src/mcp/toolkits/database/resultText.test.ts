import type { DatabaseRunResult } from "@codepit/contracts/codepitDatabase";
import { catalogText } from "@codepit/shared/databaseText";
import { assert, it } from "@effect/vitest";

import { answerTexts, RESULT } from "./resultText.ts";

const rows = (values: ReadonlyArray<string | null>, count: number): DatabaseRunResult => ({
  kind: "rows",
  statement: "",
  columns: [{ name: "a", type: "text" }],
  rows: Array.from({ length: count }, () => values),
  more: false,
  ms: 1,
});
const text = (result: DatabaseRunResult) =>
  answerTexts({ op: "run", results: [result], transaction: false })[0]!;

it("keeps null and text apart", () => {
  assert.equal(text(rows([null], 1)), '1 rows (1 ms)\n["a"]\n[null]');
  assert.equal(text(rows(["null"], 1)), '1 rows (1 ms)\n["a"]\n["null"]');
});

it("stays short whatever a table holds", () => {
  assert.isBelow(text(rows(["x".repeat(100_000)], 500)).length, 42_000);
  assert.match(text(rows(["x".repeat(100_000)], 500)), /more rows don't fit/);
  const relation = (at: number) => ({
    schema: "public",
    name: `table_${at}`,
    kind: "table" as const,
    rows: 1,
    columns: Array.from({ length: 30 }, (_, column) => ({
      name: `column_${column}`,
      type: "text",
      nullable: true,
      default: null,
      primaryKey: false,
    })),
  });
  const catalog = catalogText(
    {
      version: "PostgreSQL 17",
      database: "",
      databases: [],
      relations: Array.from({ length: 1_000 }, (_, at) => relation(at)),
      foreignKeys: [],
      indexes: [],
    },
    RESULT,
  );
  assert.isBelow(catalog.length, 42_000);
  assert.include(catalog, "public.table_999");
});
