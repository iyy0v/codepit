import { assert, describe, expect, it } from "@effect/vitest";

import { parseDatabaseUrl } from "./databaseUrl.ts";

describe("parseDatabaseUrl", () => {
  it("reads the usual URLs", () => {
    expect(
      parseDatabaseUrl("postgresql+asyncpg://me:p%40ss@db.example.com/shop?sslmode=require"),
    ).toMatchObject({
      password: "p@ss",
      target: {
        engine: "postgres",
        host: "db.example.com",
        port: 5432,
        database: "shop",
        user: "me",
        tls: "on",
      },
    });
    expect(
      parseDatabaseUrl("mongodb://a:b@h1:27017,h2:27018/app?replicaSet=rs0&authSource=admin"),
    ).toMatchObject({
      target: { host: "h1:27017,h2:27018", options: "replicaSet=rs0&authSource=admin" },
    });
    expect(parseDatabaseUrl("mongodb+srv://a:b@c.mongodb.net")).toMatchObject({
      target: { srv: true, tls: "verify", database: "" },
    });
    expect(parseDatabaseUrl("rediss://:s@cache:6380/2")).toMatchObject({
      password: "s",
      target: { engine: "redis", port: 6380, database: "2", tls: "on", user: "" },
    });
  });

  it("copes with a password that isn't encoded", () => {
    expect(parseDatabaseUrl("postgres://me:p@s:s@localhost:5433/shop")).toMatchObject({
      password: "p@s:s",
      target: { host: "localhost", port: 5433 },
    });
  });

  it.each(["mysql://a@b/c", "https://example.com", "postgres", ""])("refuses %j", (url) => {
    assert.isNull(parseDatabaseUrl(url));
  });
});
