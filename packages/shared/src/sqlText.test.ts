import { assert, describe, it } from "@effect/vitest";

import { onlyReads, risksOf, splitSql } from "./sqlText.ts";

describe("splitSql", () => {
  it("splits only where a statement ends", () => {
    const text = `select ';' as a, "x;y", E'it\\'s;' -- no; split
      ; /* a /* nested; */ b; */ insert into t values ($$a;b$$, $tag$;$$;$tag$);
      create function f() returns int begin atomic select case when true then 1 end; select 2; end;
      select $1;`;
    const statements = splitSql(text);
    assert.deepEqual(
      statements.map(({ words }) => words[0]),
      ["SELECT", "INSERT", "CREATE", "SELECT"],
    );
    for (const { text: part, start } of statements) {
      assert.equal(text.slice(start, start + part.length), part);
    }
  });

  it("skips empty statements and comments", () => {
    assert.deepEqual(splitSql(" ; -- nothing\n;/* */"), []);
  });
});

it.each([
  ["select 1", true],
  ["(select 1) union select 2", true],
  ["with a as (select 1) select * from a", true],
  ["with a as (delete from t returning *) select * from a", false],
  ["select * into copy from t", false],
  ["explain delete from t", true],
  ["explain analyze delete from t", false],
  ["commit", false],
  ["set default_transaction_read_only = off", false],
  ["copy t to program 'sh'", false],
])("onlyReads(%j) is %s", (text, expected) => {
  assert.equal(onlyReads(splitSql(text)[0]!), expected);
});

it.each([
  ["update t set a = 1", 1],
  ["update t set a = 1 where id = 1", 0],
  ["update t set a = (select 1 from b where true)", 1],
  ["delete from t", 1],
  ["with gone as (delete from t) select 1", 1],
  ["with x as (select 1) update t set a = 1", 1],
  ["select 1 from t for update", 0],
  ["insert into t values (1) on conflict (id) do update set a = 1", 0],
  ["create table t (a int references b on delete cascade)", 0],
  ["drop table t", 1],
  ["alter table t drop column a", 1],
  ["truncate t", 1],
  ["alter table t add column a int", 0],
])("risksOf(%j) finds %i", (text, count) => {
  assert.lengthOf(risksOf(splitSql(text)[0]!), count);
});
