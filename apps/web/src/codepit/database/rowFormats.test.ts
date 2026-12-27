import { assert, it } from "@effect/vitest";

import { type ExportFormat, rowWriter } from "./rowFormats";

const columns = [
  { name: "id", type: "bigint" },
  { name: "a b", type: "text" },
  { name: "ok", type: "boolean" },
  { name: "data", type: "jsonb" },
];
const written = (format: ExportFormat) => {
  const writer = rowWriter(format, columns, { schema: "public", name: "t" });
  return (
    writer.start +
    writer.rows([["9007199254740993", 'x "y", z', "t", '{"a":1}']]) +
    writer.rows([["2", "", null, null]]) +
    writer.end
  );
};

it("writes CSV", () => {
  assert.equal(
    written("csv"),
    'id,a b,ok,data\r\n9007199254740993,"x ""y"", z",t,"{""a"":1}"\r\n2,"",,\r\n',
  );
});

it("writes JSON that keeps every digit", () => {
  assert.include(written("json"), '"id": 9007199254740993');
  assert.deepEqual(JSON.parse(written("json")), [
    { id: 9007199254740992, "a b": 'x "y", z', ok: true, data: { a: 1 } },
    { id: 2, "a b": "", ok: null, data: null },
  ]);
});

it("writes SQL", () => {
  assert.include(
    written("sql"),
    `insert into "public"."t" ("id", "a b", "ok", "data") values\n  ('9007199254740993', 'x "y", z', 't', '{"a":1}');`,
  );
});
