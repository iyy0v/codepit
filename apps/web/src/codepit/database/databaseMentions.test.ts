import type { DatabaseCatalog, DatabaseConnection } from "@codepit/contracts/codepitDatabase";
import { assert, it } from "@effect/vitest";

import { matchDatabases } from "./databaseMentions";

const relation = (name: string) => ({
  schema: "public",
  name,
  kind: "table" as const,
  rows: 1,
  columns: ["id", "status"].map((column) => ({
    name: column,
    type: "text",
    nullable: true,
    default: null,
    primaryKey: false,
  })),
});
const catalog: DatabaseCatalog = {
  version: "",
  database: "shop",
  databases: [],
  relations: ["paid_orders", "orders", "customers"].map(relation),
  foreignKeys: [],
  indexes: [],
};
const connection = {
  id: "c",
  name: "shop",
  label: "development",
  target: { engine: "postgres", database: "shop" },
} as DatabaseConnection;
const labels = (query: string) =>
  matchDatabases([{ connection, catalog }], query).map(({ label }) => label);

it("offers tables, and columns once there is a dot", () => {
  assert.deepEqual(labels("ord"), ["orders", "paid_orders"]);
  assert.deepEqual(labels("orders.st"), ["orders.status", "paid_orders.status"]);
  assert.deepEqual(labels("shop"), ["shop"]);
  assert.deepEqual(labels(""), []);
  assert.deepEqual(labels("nothing"), []);
});
