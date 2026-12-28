import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DATABASE_LOCKED,
  type DatabaseCall,
  type DatabaseSaveInput,
} from "@codepit/contracts/codepitDatabase";
import * as HostProcess from "@codepit/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as Databases from "./Databases.ts";

/** Stands in for the worker: "write" needs writing to be allowed, "risky" a confirmation. */
const WORKER = `#!/usr/bin/env node
let opened;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const reply = (value) => console.log(JSON.stringify(value));
  if (opened === undefined) {
    opened = message;
    return reply(message.password === "wrong" ? { id: 0, error: "refused" } : { id: 0, answer: { op: "done" } });
  }
  const { id, call, write, confirmed } = message;
  if (call.op !== "run") return reply({ id, answer: { op: "done" } });
  if (call.text === "crash") process.exit(1);
  if (/write|risky/.test(call.text) && !write) return reply({ id, error: ${JSON.stringify(DATABASE_LOCKED)} });
  if (/risky/.test(call.text) && !confirmed) return reply({ id, answer: { op: "confirm", risks: ["Risky"] } });
  const text = call.text === "password" ? opened.password : "ran " + call.text;
  reply({ id, answer: { op: "run", transaction: false, results: [{ kind: "message", statement: call.text, text, ms: 1 }] } });
});
`;

const layerTest = Layer.unwrap(
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "codepit-databases-" });
    const executable = path.join(folder, "worker.cjs");
    yield* fileSystem.writeFileString(executable, WORKER, { mode: 0o755 });
    return Databases.layer.pipe(
      Layer.provide(ProcessRunner.layer),
      Layer.provideMerge(ServerConfig.layerTest(folder, { prefix: "codepit-databases-state-" })),
      Layer.provide(Layer.succeed(HostProcess.ExecutablePath, executable)),
      Layer.provide(Layer.succeed(HostProcess.IsExecutable, true)),
    );
  }),
).pipe(Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)));

const input = (change: Partial<DatabaseSaveInput> = {}): DatabaseSaveInput => ({
  id: null,
  name: "Shop",
  folder: "/work/shop",
  label: "development",
  target: {
    engine: "postgres",
    host: "db.example.com",
    port: 5432,
    database: "shop",
    user: "me",
    tls: "off",
    srv: false,
    options: "",
    ssh: null,
  },
  source: { kind: "manual" },
  agents: "off",
  password: null,
  ...change,
});
const run = (text: string): DatabaseCall => ({
  op: "run",
  session: "s",
  run: "r",
  text,
  limit: 1,
  explain: null,
});
const problem = <A, E extends { readonly detail: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(Effect.map(({ detail }) => detail));
const state = Effect.flatMap(Databases.Databases, ({ watch }) =>
  Stream.runHead(watch).pipe(Effect.map(Option.getOrThrow)),
);
const text = (answer: Effect.Success<ReturnType<Databases.Databases["Service"]["call"]>>) =>
  answer.op === "run" && answer.results[0]?.kind === "message" ? answer.results[0].text : answer.op;

it.layer(layerTest)("Databases", (it) => {
  it.effect("keeps passwords on this side", () =>
    Effect.gen(function* () {
      const databases = yield* Databases.Databases;
      const { id } = yield* databases.save(input({ password: Redacted.make("hunter2") }));
      const call = (sent: string) => databases.call({ id, call: run(sent), confirm: null });
      assert.equal(text(yield* call("password")), "hunter2");
      const { connections } = yield* state;
      assert.isTrue(connections[0]!.passwordSaved);
      assert.notInclude(JSON.stringify(connections), "hunter2");
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const stored = yield* Effect.flatMap(FileSystem.FileSystem, (fileSystem) =>
        fileSystem.readFileString(`${stateDir}/codepit-databases.json`),
      );
      assert.notInclude(stored, "hunter2");

      yield* call("alter role me password 'hunter3'");
      const history = yield* databases.call({ id, call: { op: "history" }, confirm: null });
      assert.notInclude(JSON.stringify(history), "hunter3");
      assert.include(JSON.stringify(history), '"password"');
    }),
  );

  it.effect("starts again after its worker ended", () =>
    Effect.gen(function* () {
      const databases = yield* Databases.Databases;
      const { id } = yield* databases.save(input());
      const call = (sent: string) => databases.call({ id, call: run(sent), confirm: null });
      assert.equal(text(yield* call("write")), "ran write");
      assert.equal(yield* problem(call("crash")), "The connection ended.");
      assert.equal(text(yield* call("again")), "ran again");
    }),
  );

  it.effect("locks production until its name is typed", () =>
    Effect.gen(function* () {
      const databases = yield* Databases.Databases;
      const { id } = yield* databases.save(input({ label: "production" }));
      const call = (sent: string, confirm: string | null = null) =>
        databases.call({ id, call: run(sent), confirm });
      assert.equal(yield* problem(call("write")), DATABASE_LOCKED);
      assert.equal(yield* problem(call("write", "shop")), DATABASE_LOCKED);
      yield* problem(databases.act({ kind: "unlock", id, typed: "Shop" }));
      yield* databases.act({ kind: "unlock", id, typed: "shop" });
      assert.equal(text(yield* call("write")), "ran write");
      assert.equal(text(yield* call("risky")), "confirm");
      assert.include(yield* problem(call("risky", "yes")), "isn't the name");
      assert.equal(text(yield* call("risky", "shop")), "ran risky");
      yield* databases.act({ kind: "lock", id });
      assert.equal(yield* problem(call("write")), DATABASE_LOCKED);
      // Changing what a connection is for doesn't carry an unlock over.
      yield* databases.act({ kind: "unlock", id, typed: "shop" });
      yield* databases.save(input({ id, label: "production", name: "Other" }));
      assert.equal(yield* problem(call("write")), DATABASE_LOCKED);
    }),
  );

  it.effect("lets agents in only as far as the user allows", () =>
    Effect.gen(function* () {
      const databases = yield* Databases.Databases;
      const { id } = yield* databases.save(input());
      const ask = (sent: string, mayAsk = true) =>
        databases.agents.call({ id, call: run(sent), reason: "why", mayAsk, owner: "thread" });
      assert.include(yield* problem(ask("read")), "hasn't let agents");
      yield* databases.save(input({ id, agents: "read" }));
      assert.equal((yield* ask("read")).kind, "answer");
      // Development is writable for the user, never for an agent by itself.
      assert.equal(yield* problem(ask("write")), DATABASE_LOCKED);

      yield* databases.save(input({ id, agents: "ask" }));
      assert.equal(yield* problem(ask("write", false)), DATABASE_LOCKED);
      const answer = Effect.fnUntraced(function* (allow: boolean) {
        const asking = yield* Effect.forkChild(ask("risky write"));
        const request = yield* databases.watch.pipe(
          Stream.map(({ connections }) => connections.find((each) => each.id === id)?.requests[0]),
          Stream.filter((found) => found !== undefined),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
        assert.deepInclude(request, { text: "risky write", reason: "why" });
        yield* databases.act({ kind: "answer", id, requestId: request.id, allow });
        const again = databases.act({ kind: "answer", id, requestId: request.id, allow: true });
        assert.include(yield* problem(again), "already been answered");
        return yield* Fiber.join(asking);
      });
      assert.deepEqual(yield* answer(false), { kind: "refused" });
      const allowed = yield* answer(true);
      assert.equal(
        allowed.kind === "answer" ? text(allowed.answer) : allowed.kind,
        "ran risky write",
      );
      assert.include(yield* problem(databases.agents.result("nope", "thread")), "no such request");
    }),
  );

  it.effect("works with each branch's database, else the project default", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const databases = yield* Databases.Databases;
        const fileSystem = yield* FileSystem.FileSystem;
        const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "codepit-branch-" });
        yield* Effect.flatMap(ProcessRunner.ProcessRunner, (runner) =>
          runner.run({ command: "git", args: ["init", "-q", "-b", "dev", repo] }),
        ).pipe(Effect.provide(ProcessRunner.layer));
        const dev = yield* databases.save(input({ name: "Dev", folder: repo }));
        const main = yield* databases.save(input({ name: "Main", folder: repo }));
        const chosen = Effect.gen(function* () {
          const { connections } = yield* state;
          return yield* databases.agents.forBranch(
            connections.filter((each) => each.folder === repo),
            [repo],
          );
        });

        assert.isNull(yield* chosen);
        yield* databases.act({ kind: "set-default", id: main.id, folder: repo });
        assert.equal(yield* chosen, main.id);
        yield* databases.act({ kind: "link", id: dev.id, folder: repo, branch: "dev" });
        assert.equal(yield* chosen, dev.id);

        // A second link for the branch replaces the first.
        yield* databases.act({ kind: "link", id: main.id, folder: repo, branch: "dev" });
        assert.deepEqual(
          (yield* state).links.filter((link) => link.folder === repo),
          [{ folder: repo, branch: "dev", connectionId: main.id }],
        );
        yield* databases.act({ kind: "link", id: dev.id, folder: repo, branch: "dev" });

        yield* databases.act({ kind: "unlink", folder: repo, branch: "dev" });
        assert.equal(yield* chosen, main.id);
        yield* databases.act({ kind: "clear-default", folder: repo });
        assert.isNull(yield* chosen);

        // Removing a connection takes its links and default with it.
        yield* databases.act({ kind: "link", id: dev.id, folder: repo, branch: "dev" });
        yield* databases.act({ kind: "set-default", id: dev.id, folder: repo });
        yield* databases.act({ kind: "remove", id: dev.id });
        const after = yield* state;
        assert.isFalse(after.links.some((link) => link.connectionId === dev.id));
        assert.isFalse(after.defaults.some((each) => each.connectionId === dev.id));
        yield* databases.act({ kind: "remove", id: main.id });
      }),
    ),
  );
});
