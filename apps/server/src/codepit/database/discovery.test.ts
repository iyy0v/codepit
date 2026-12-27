import { parseDatabaseUrl } from "@codepit/shared/databaseUrl";
import { assert, expect, it } from "@effect/vitest";

import { containerAt, databaseContainers, databasesInEnv, guessLabel } from "./discovery.ts";

it("finds databases in variables", () => {
  const found = databasesInEnv({
    PASSWORD: "x$y",
    DATABASE_URL: "postgres://me:${PASSWORD}@localhost:5433/${NAME:-shop}",
    DB_HOST: "localhost",
    DB_PORT: "5433",
    DB_NAME: "shop",
    PGHOST: "other",
    PGUSER: "pg",
    PGPASSWORD: "secret",
    PGDATABASE: "main",
    REDIS_HOST: "cache",
    REDIS_DB: "3",
    MAIL_HOST: "smtp.example.com",
    LEGACY_DB_HOST: "old",
    LEGACY_DB_PORT: "3306",
  });
  expect(found.map(({ key }) => key)).toEqual(["DATABASE_URL", "PG", "REDIS"]);
  expect(found[0]).toMatchObject({ password: "x$y", target: { database: "shop" } });
  expect(found[1]).toMatchObject({ password: "secret", target: { user: "pg", database: "main" } });
  expect(found[2]).toMatchObject({ target: { database: "3" } });
});

it("guesses what a database is for", () => {
  const { target } = parseDatabaseUrl("postgres://a@db.example.com/shop")!;
  assert.equal(guessLabel(".env.production", target), "production");
  assert.equal(guessLabel(".env", { ...target, host: "shop-prod.example.com" }), "production");
  assert.equal(guessLabel(".env", target), "staging");
  assert.equal(guessLabel(".env", { ...target, host: "localhost" }), "development");
  assert.equal(
    guessLabel(".env", { ...target, host: "localhost", database: "products" }),
    "development",
  );
});

it("finds containers and what a Compose name means", () => {
  const inspected = (name: string, folder: string, ports: unknown) => ({
    Name: `/${name}`,
    Args: ["postgres"],
    Config: {
      Image: "postgres:17-alpine",
      Env: ["POSTGRES_PASSWORD=secret=1", "POSTGRES_DB=shop"],
      Labels: {
        "com.docker.compose.service": "db",
        "com.docker.compose.project.working_dir": folder,
      },
    },
    NetworkSettings: { Ports: ports, Networks: { a: { IPAddress: "172.20.0.2" } } },
  });
  const containers = databaseContainers(
    JSON.stringify([
      inspected("one-db-1", "/work/one", { "5432/tcp": null }),
      inspected("two-db-1", "/work/two", { "5432/tcp": [{ HostPort: "5440" }] }),
      { Name: "/web", Config: { Image: "nginx" } },
    ]),
  );
  expect(containers.map(({ address }) => address)).toMatchObject([
    { password: "secret=1", target: { host: "172.20.0.2", port: 5432, user: "postgres" } },
    { target: { host: "127.0.0.1", port: 5440 } },
  ]);
  const { target } = parseDatabaseUrl("postgres://a@db/shop")!;
  assert.equal(containerAt(target, "/work/two/api", containers)?.name, "two-db-1");
  assert.isNull(containerAt(target, "/work/three", containers));
  assert.equal(
    containerAt({ ...target, host: "localhost", port: 5440 }, null, containers)?.name,
    "two-db-1",
  );
});
