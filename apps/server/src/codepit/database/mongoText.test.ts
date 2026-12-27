import { assert, describe, it } from "@effect/vitest";
import { BSON } from "mongodb";

import { MongoTextError, parseMongoText, parseMongoValue } from "./mongoText.ts";

const { EJSON } = BSON;

describe("parseMongoText", () => {
  it("reads statements as the shell writes them", () => {
    const [find, count, command, odd] = parseMongoText(`
      // the newest ones
      db.orders.items.find({ status: 'paid', "total": { $gt: 1e2 }, }).sort({_id: -1}).limit(5);
      db.getCollection("a-b").countDocuments()
      db.runCommand({ ping: 1 }); db["c d"].drop()`);
    assert.equal(find!.collection, "orders.items");
    assert.deepEqual(find!.calls, [
      { name: "find", args: [{ status: "paid", total: { $gt: 100 } }] },
      { name: "sort", args: [{ _id: -1 }] },
      { name: "limit", args: [5] },
    ]);
    assert.equal(count!.collection, "a-b");
    assert.isNull(command!.collection);
    assert.equal(odd!.collection, "c d");
  });

  it.each([
    "users.find()",
    "db.users",
    "db.users.find({ a: b })",
    "db.users.find({ a: ISODate('x') })",
    "db.users.find({ a: 1 }",
  ])("explains what is wrong with %j", (text) =>
    assert.throws(() => parseMongoText(text), MongoTextError),
  );
});

it.each([
  [`{ _id: ObjectId("64b7f0a2c3d4e5f601234567") }`, `{"_id":{"$oid":"64b7f0a2c3d4e5f601234567"}}`],
  [
    `{ at: new ISODate("2026-01-02T00:00:00Z") }`,
    `{"at":{"$date":{"$numberLong":"1767312000000"}}}`,
  ],
  [`{ n: NumberLong("9007199254740993") }`, `{"n":{"$numberLong":"9007199254740993"}}`],
  [`{ n: NumberLong(5) }`, `{"n":{"$numberLong":"5"}}`],
  [`{ n: { $numberDouble: "1" } }`, `{"n":{"$numberDouble":"1.0"}}`],
  [`{ n: 9007199254740993 }`, `{"n":{"$numberLong":"9007199254740993"}}`],
  [`{ name: /^a[/]b/i }`, `{"name":{"$regularExpression":{"pattern":"^a[/]b","options":"i"}}}`],
])("reads %s", (text, expected) => {
  const written = EJSON.stringify(parseMongoValue(text, {}), { relaxed: false });
  assert.deepEqual(JSON.parse(written), JSON.parse(expected));
});
