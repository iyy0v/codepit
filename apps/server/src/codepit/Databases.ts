// Codepit: the databases of each project. Each connection runs in a worker process of its own, on
// the VPN of its folder; passwords stay on this side and never reach a client.
import * as NodeUtil from "node:util";

import { CodepitHostError } from "@codepit/contracts/codepit";
import {
  DATABASE_LOCKED,
  DATABASE_UNLOCK_MINUTES,
  type DatabaseActInput,
  DatabaseAgentAccess,
  type DatabaseAgentRequest,
  type DatabaseAnswer,
  type DatabaseCall,
  type DatabaseCallInput,
  type DatabaseCandidate,
  type DatabaseConnection,
  databaseConfirmName,
  type DatabaseDiscoverInput,
  type DatabaseDiscoverResult,
  DatabaseBranchLink,
  databaseForBranch,
  DatabaseHistoryEntry,
  DatabaseLabel,
  DatabaseProjectDefault,
  DatabaseSavedQuery,
  type DatabaseSaveInput,
  type DatabaseSaveResult,
  DatabaseSource,
  type DatabaseState,
  DatabaseTarget,
} from "@codepit/contracts/codepitDatabase";
import { writeFileStringAtomically } from "@codepit/shared/atomicWrite";
import { type DatabaseAddress, isLocalHost } from "@codepit/shared/databaseUrl";
import * as HostProcess from "@codepit/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { AgentNetwork } from "../process/agentNetwork.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  containerAt,
  type DatabaseContainer,
  databaseContainers,
  databasesInEnv,
  guessLabel,
  related,
} from "./database/discovery.ts";
import { type CallRequest, type OpenRequest, type WorkerReply } from "./database/driver.ts";
import { risksOf, splitSql } from "@codepit/shared/sqlText";

const StoredConnection = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  folder: Schema.NullOr(Schema.String),
  label: DatabaseLabel,
  target: DatabaseTarget,
  source: DatabaseSource,
  agents: DatabaseAgentAccess,
  /** Used instead of the database its source names. */
  otherDatabase: Schema.NullOr(Schema.String),
  passwordSaved: Schema.Boolean,
});
type StoredConnection = typeof StoredConnection.Type;
const Stored = Schema.Struct({
  connections: Schema.Array(StoredConnection),
  queries: Schema.Array(DatabaseSavedQuery),
  // Stores written before branch links have neither.
  links: Schema.Array(DatabaseBranchLink).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  defaults: Schema.Array(DatabaseProjectDefault).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
});
type Stored = typeof Stored.Type;
const StoredJson = Schema.fromJsonString(Stored);
const decodeStored = Schema.decodeEffect(StoredJson);
const encodeStored = Schema.encodeEffect(StoredJson);

const HistoryJson = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Array(DatabaseHistoryEntry)),
);
const decodeHistory = Schema.decodeEffect(HistoryJson);
const encodeHistory = Schema.encodeEffect(HistoryJson);
const HISTORY_ENTRIES = 300;
const HISTORY_TEXT = 10_000;

const encodeRequest = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const decodeReply = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

type Live = Pick<DatabaseConnection, "status" | "detail" | "viaVpn" | "writableUntil" | "requests">;
const OFF: Live = { status: "off", detail: null, viaVpn: false, writableUntil: 0, requests: [] };

/** Unused connections close after this; what is open in them is lost. */
const IDLE = Duration.minutes(30);
/** An agent's tool call can't wait longer than this for the user. */
const APPROVAL_PATIENCE = "50 seconds";

const isHostError = Schema.is(CodepitHostError);
const problem = (operation: string) => (cause: unknown) =>
  isHostError(cause)
    ? cause
    : new CodepitHostError({
        operation,
        detail: cause instanceof Error ? cause.message : String(cause),
      });
const failWith = (operation: string, detail: string) => new CodepitHostError({ operation, detail });

interface Worker {
  readonly send: (
    request: Omit<CallRequest, "id" | "folder">,
  ) => Effect.Effect<DatabaseAnswer, CodepitHostError>;
  readonly scope: Scope.Closeable;
  usedAt: number;
  busy: number;
}

export type AgentAnswer =
  | { readonly kind: "answer"; readonly answer: DatabaseAnswer }
  | { readonly kind: "waiting"; readonly requestId: string }
  | { readonly kind: "refused" };

export class Databases extends Context.Service<
  Databases,
  {
    readonly watch: Stream.Stream<DatabaseState>;
    readonly discover: (
      input: DatabaseDiscoverInput,
    ) => Effect.Effect<DatabaseDiscoverResult, CodepitHostError>;
    readonly save: (
      input: DatabaseSaveInput,
    ) => Effect.Effect<DatabaseSaveResult, CodepitHostError>;
    readonly act: (
      input: DatabaseActInput,
    ) => Effect.Effect<Record<string, never>, CodepitHostError>;
    readonly call: (input: DatabaseCallInput) => Effect.Effect<DatabaseAnswer, CodepitHostError>;
    /** For agents: only connections that let them in, and writes only once the user agrees. */
    readonly agents: {
      readonly connections: Effect.Effect<ReadonlyArray<DatabaseConnection>>;
      /**
       * The id of the one among `connections` the user works with in these folders, on the
       * branch checked out in the first: its branch link, else the project's default.
       */
      readonly forBranch: (
        connections: ReadonlyArray<DatabaseConnection>,
        folders: ReadonlyArray<string>,
      ) => Effect.Effect<string | null>;
      readonly call: (input: {
        readonly id: string;
        readonly call: DatabaseCall;
        readonly reason: string;
        /** Whether a write may be put to the user, where the connection allows that. */
        readonly mayAsk: boolean;
        /** Who asks; nobody else can read the result. */
        readonly owner?: string;
      }) => Effect.Effect<AgentAnswer, CodepitHostError>;
      readonly result: (
        requestId: string,
        owner: string,
      ) => Effect.Effect<AgentAnswer, CodepitHostError>;
    };
  }
>()("codepit/codepit/Databases") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const runner = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const network = yield* AgentNetwork;
  const environment = yield* HostProcess.Environment;
  const executable = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const layerScope = yield* Effect.scope;
  const storePath = path.join(config.stateDir, "codepit-databases.json");
  const historyPath = path.join(config.stateDir, "codepit-database-history.json");
  const backupsPath = path.join(config.stateDir, "database-backups");
  const secretName = (id: string) => `database-${id}`;

  const readFile = <A, E>(
    file: string,
    decode: (text: string) => Effect.Effect<A, E>,
    fallback: A,
  ) =>
    fileSystem.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(Option.none<string>()),
      ),
      Effect.flatMap(
        Option.match({ onNone: () => Effect.succeed(fallback), onSome: (text) => decode(text) }),
      ),
      Effect.catch((error) =>
        Effect.logWarning("Could not read the database settings", { cause: error, file }).pipe(
          Effect.as(fallback),
        ),
      ),
    );
  const writeFile = (filePath: string, contents: string) =>
    writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );

  const settings = yield* SubscriptionRef.make(
    yield* readFile<Stored, Schema.SchemaError>(storePath, decodeStored, {
      connections: [],
      queries: [],
      links: [],
      defaults: [],
    }),
  );
  const live = yield* SubscriptionRef.make<ReadonlyMap<string, Live>>(new Map());
  const writes = yield* Semaphore.make(1);
  const history = new Map(
    Object.entries(
      yield* readFile<
        Readonly<Record<string, ReadonlyArray<DatabaseHistoryEntry>>>,
        Schema.SchemaError
      >(historyPath, decodeHistory, {}),
    ),
  );

  const change = (id: string, patch: (before: Live) => Partial<Live>) =>
    SubscriptionRef.update(live, (all) => {
      const before = all.get(id) ?? OFF;
      return new Map(all).set(id, { ...before, ...patch(before) });
    });
  const update = (next: (before: Stored) => Stored) =>
    writes.withPermit(
      Effect.gen(function* () {
        const value = next(yield* SubscriptionRef.get(settings));
        yield* writeFile(storePath, yield* encodeStored(value));
        yield* SubscriptionRef.set(settings, value);
      }),
    );
  const known = Effect.fnUntraced(function* (id: string) {
    const { connections } = yield* SubscriptionRef.get(settings);
    const found = connections.find((connection) => connection.id === id);
    return found ?? (yield* failWith("use the database", "This connection was removed."));
  });

  const forClient = (
    { otherDatabase: _, ...connection }: StoredConnection,
    all: ReadonlyMap<string, Live>,
  ): DatabaseConnection => {
    const state = all.get(connection.id) ?? OFF;
    return {
      ...connection,
      ...state,
      writableUntil: connection.label === "development" ? null : state.writableUntil,
    };
  };
  const read = Effect.gen(function* () {
    const { connections, defaults, links, queries } = yield* SubscriptionRef.get(settings);
    const all = yield* SubscriptionRef.get(live);
    return {
      queries,
      links,
      defaults,
      connections: connections.map((each) => forClient(each, all)),
    };
  });
  const watch = Stream.merge(
    SubscriptionRef.changes(settings).pipe(Stream.as(undefined)),
    SubscriptionRef.changes(live).pipe(Stream.as(undefined)),
  ).pipe(Stream.mapEffect(() => read));

  const docker = (args: ReadonlyArray<string>) =>
    runner.run({
      command: "docker",
      args,
      timeout: "10 seconds",
      maxOutputBytes: 16 * 1024 * 1024,
      outputMode: "truncate",
    });
  /** The running ones. Without Docker there are none. */
  /** The branch checked out in the folder; null when detached, outside Git or on any failure. */
  const branchOf = (cwd: string) =>
    runner
      .run({
        command: "git",
        args: ["-C", cwd, "symbolic-ref", "--short", "-q", "HEAD"],
        timeout: "5 seconds",
        maxOutputBytes: 4096,
        outputMode: "truncate",
      })
      .pipe(
        Effect.map(({ stdout }) => stdout.trim() || null),
        Effect.orElseSucceed(() => null),
      );
  const containers: Effect.Effect<ReadonlyArray<DatabaseContainer>> = Effect.gen(function* () {
    const ids = (yield* docker(["ps", "-q"])).stdout.split("\n").filter((id) => id !== "");
    if (ids.length === 0) return [];
    // One that stops in between makes the command fail, but the others are still printed.
    const { stdout } = yield* docker(["inspect", ...ids]);
    return yield* Effect.try({
      try: () => databaseContainers(stdout),
      catch: problem("read Docker"),
    });
  }).pipe(Effect.orElseSucceed(() => []));

  const SKIPPED = /^(node_modules|vendor|dist|build|out|target|coverage|venv|__pycache__|\..*)$/;
  const envFiles = Effect.fn("Databases.envFiles")(function* (folder: string) {
    const found: string[] = [];
    let level = [folder];
    for (let depth = 0; depth <= 3 && level.length > 0; depth += 1) {
      const below: string[] = [];
      for (const at of level) {
        const names = yield* fileSystem.readDirectory(at).pipe(Effect.orElseSucceed(() => []));
        for (const name of names) {
          const full = path.join(at, name);
          if (!/^\.env(\.|$)|\.env$/.test(name)) {
            // Reading a file as a folder just finds nothing; most of them have an extension.
            if (!name.includes(".") && !SKIPPED.test(name)) below.push(full);
          } else if (!/example|sample|template|dist$/i.test(name)) found.push(full);
        }
      }
      level = below.slice(0, 500);
    }
    return found.slice(0, 60);
  });
  const databasesOfFile = (file: string) =>
    fileSystem
      .readFileString(file)
      .pipe(Effect.map((text) => databasesInEnv(NodeUtil.parseEnv(text))));

  const discover: Databases["Service"]["discover"] = Effect.fn("Databases.discover")(
    function* ({ folder }) {
      if (!path.isAbsolute(folder)) return yield* failWith("look for databases", "Pick a folder.");
      const running = yield* containers;
      const taken = new Set<string>();
      const fromFiles = yield* Effect.forEach(yield* envFiles(folder), (file) =>
        databasesOfFile(file).pipe(
          Effect.orElseSucceed(() => []),
          Effect.map((all) =>
            all.map(({ key, target }): DatabaseCandidate => {
              const container = containerAt(target, folder, running);
              if (container !== null) taken.add(container.name);
              const place = path.relative(folder, file);
              return {
                name: target.database && target.engine !== "redis" ? target.database : target.host,
                here: true,
                label: guessLabel(place, target),
                target,
                source: { kind: "env", path: file, key },
              };
            }),
          ),
        ),
      );
      const fromDocker = running
        .filter(({ name }) => !taken.has(name))
        .map((container): DatabaseCandidate => ({
          name: container.name,
          here: container.folder !== null && related(folder, container.folder),
          label: "development",
          target: container.address.target,
          source: { kind: "docker", container: container.name },
        }));
      return { candidates: [...fromFiles.flat(), ...fromDocker] };
    },
    Effect.mapError(problem("look for databases")),
  );

  /** Where a connection leads right now. */
  const resolve = Effect.fn("Databases.resolve")(function* (stored: StoredConnection) {
    const running = yield* containers;
    const saved = Option.map(yield* secrets.get(secretName(stored.id)), (bytes) =>
      new TextDecoder().decode(bytes),
    );
    const { source } = stored;
    let found: DatabaseAddress;
    let container: DatabaseContainer | null = null;
    if (source.kind === "manual") found = { target: stored.target, password: "" };
    else if (source.kind === "env") {
      const inFile = (yield* databasesOfFile(source.path).pipe(
        Effect.mapError(() => failWith("connect", `${source.path} can't be read anymore.`)),
      )).find(({ key }) => key === source.key);
      if (inFile === undefined) {
        return yield* failWith("connect", `${source.path} doesn't have ${source.key} anymore.`);
      }
      found = inFile;
    } else {
      container = running.find(({ name }) => name === source.container) ?? null;
      if (container === null) {
        return yield* failWith("connect", `The container "${source.container}" isn't running.`);
      }
      found = container.address;
    }
    let target: DatabaseTarget = {
      ...found.target,
      ssh: stored.target.ssh,
      tls: stored.target.tls,
      database: stored.otherDatabase ?? found.target.database,
    };
    const shown = target;
    if (container === null && target.ssh === null) {
      container = containerAt(target, stored.folder, running);
      if (container !== null) {
        const { host, port } = container.address.target;
        target = { ...target, host, port };
      }
    }
    return {
      shown,
      open: {
        target,
        password: Option.getOrElse(saved, () => found.password),
        container: container?.name ?? null,
      } satisfies OpenRequest,
    };
  });

  const entry = yield* path.fromFileUrl(
    // In a bundle import.meta.url is bin.mjs; development and tests use this source module.
    new URL(import.meta.url.endsWith(".ts") ? "../bin.ts" : "./bin.mjs", import.meta.url),
  );
  const start = Effect.fn("Databases.start")(function* (stored: StoredConnection) {
    const { open, shown } = yield* resolve(stored);
    if (shown.host !== stored.target.host || shown.port !== stored.target.port) {
      yield* update((before) => ({
        ...before,
        connections: before.connections.map((each) =>
          each.id === stored.id ? { ...each, target: shown } : each,
        ),
      }));
    }
    const onHost =
      open.container !== null || (open.target.ssh === null && isLocalHost(open.target.host));
    const viaVpn =
      !onHost && stored.folder !== null && (yield* network.networkOf(stored.folder)) !== null;
    yield* change(stored.id, () => ({ viaVpn }));
    const plain = {
      command: executable,
      args: [
        ...(isExecutable
          ? []
          : [...(entry.endsWith(".ts") ? ["--experimental-strip-types"] : []), entry]),
        "__database-worker",
      ],
    };
    const { command, args } = viaVpn
      ? yield* network.reach(stored.folder!, plain, { connect: true })
      : plain;

    const scope = yield* Scope.fork(layerScope);
    return yield* Effect.gen(function* () {
      const requests = yield* Queue.unbounded<string, never>();
      const waiting = new Map<number, Deferred.Deferred<DatabaseAnswer, CodepitHostError>>();
      let errors = "";
      const handle = yield* spawner
        .spawn(
          ChildProcess.make(command, args, {
            env: { ...environment, ELECTRON_RUN_AS_NODE: "1", NODE_NO_WARNINGS: "1" },
            stdin: { stream: "pipe", endOnDone: true },
            forceKillAfter: "3 seconds",
          }),
        )
        .pipe(Scope.provide(scope));
      const ended = Effect.gen(function* () {
        const lost = failWith(
          "use the database",
          errors.trim().split("\n").at(-1) || "The connection ended.",
        );
        if (workers.get(stored.id)?.scope === scope) {
          workers.delete(stored.id);
          yield* change(stored.id, () => ({ status: "failed", detail: lost.detail }));
        }
        for (const deferred of waiting.values()) yield* Deferred.fail(deferred, lost);
        waiting.clear();
      });
      yield* Stream.fromQueue(requests).pipe(
        Stream.encodeText,
        Stream.run(handle.stdin),
        Effect.ignore,
        Effect.forkIn(scope),
      );
      yield* handle.stderr.pipe(
        Stream.decodeText(),
        Stream.runForEach((text) =>
          Effect.sync(() => {
            errors = `${errors}${text}`.slice(-2_000);
          }),
        ),
        Effect.ignore,
        Effect.forkIn(scope),
      );
      yield* handle.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach((line) =>
          Effect.suspend(() => {
            const reply = decodeReply(line) as WorkerReply;
            const deferred = waiting.get(reply.id);
            waiting.delete(reply.id);
            if (deferred === undefined) return Effect.void;
            return "answer" in reply
              ? Deferred.succeed(deferred, reply.answer)
              : Deferred.fail(deferred, failWith("use the database", reply.error));
          }),
        ),
        Effect.ignore,
        Effect.andThen(ended),
        Effect.forkIn(scope),
      );
      let nextId = 0;
      const ask = Effect.fnUntraced(function* (line: (id: number) => unknown) {
        const id = nextId++;
        const deferred = yield* Deferred.make<DatabaseAnswer, CodepitHostError>();
        waiting.set(id, deferred);
        yield* Queue.offer(requests, `${encodeRequest(line(id))}\n`);
        return yield* Deferred.await(deferred);
      });
      // The first one opens the connection.
      yield* ask(() => open).pipe(Effect.timeout("60 seconds"));
      const worker: Worker = {
        scope,
        usedAt: yield* Clock.currentTimeMillis,
        busy: 0,
        send: (request) =>
          ask((id) => ({ ...request, id, folder: path.join(backupsPath, stored.id) })).pipe(
            // Whoever asked is gone, so nobody waits for the query anymore.
            Effect.onInterrupt(() =>
              request.call.op === "run"
                ? Queue.offer(
                    requests,
                    `${encodeRequest({
                      ...request,
                      id: nextId++,
                      folder: "",
                      call: { op: "cancel", run: request.call.run },
                    })}\n`,
                  )
                : Effect.void,
            ),
          ),
      };
      return worker;
    }).pipe(Effect.onError(() => Scope.close(scope, Exit.void)));
  });

  const workers = new Map<string, Worker>();
  const gates = new Map<string, Semaphore.Semaphore>();
  const gateOf = (id: string) => {
    const gate = gates.get(id) ?? Semaphore.makeUnsafe(1);
    gates.set(id, gate);
    return gate;
  };
  const connect = Effect.fn("Databases.connect")(function* (id: string) {
    const open = workers.get(id);
    if (open !== undefined) return open;
    const stored = yield* known(id);
    yield* change(id, () => ({ status: "connecting", detail: null }));
    return yield* start(stored).pipe(
      Effect.mapError(problem("connect")),
      Effect.tap((worker) => {
        workers.set(id, worker);
        return change(id, () => ({ status: "on", detail: null }));
      }),
      Effect.tapError(({ detail }) => change(id, () => ({ status: "failed", detail }))),
      Effect.onInterrupt(() => change(id, () => ({ status: "off", detail: null }))),
    );
  });
  const disconnect = Effect.fn("Databases.disconnect")(function* (id: string) {
    const worker = workers.get(id);
    workers.delete(id);
    if (worker !== undefined) yield* Scope.close(worker.scope, Exit.void);
    yield* change(id, () => ({ status: "off", detail: null, viaVpn: false }));
  });
  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const [id, worker] of workers) {
      if (worker.busy === 0 && now - worker.usedAt > Duration.toMillis(IDLE)) {
        yield* gateOf(id).withPermit(disconnect(id));
      }
    }
  }).pipe(Effect.delay("1 minute"), Effect.forever, Effect.forkIn(layerScope));

  const remember = Effect.fn("Databases.remember")(
    function* (id: string, entry: DatabaseHistoryEntry) {
      // The one kind of statement that has a password in it.
      if (/password\s*'|identified\s+by|^\s*(auth|acl|config\s+set)\b/i.test(entry.text)) return;
      const before = (history.get(id) ?? []).filter(({ text }) => text !== entry.text);
      history.set(id, [entry, ...before].slice(0, HISTORY_ENTRIES));
      yield* writes.withPermit(
        Effect.suspend(() => encodeHistory(Object.fromEntries(history))).pipe(
          Effect.flatMap((text) => writeFile(historyPath, text)),
        ),
      );
    },
    (effect) => Effect.ignore(effect),
  );

  const perform = Effect.fn("Databases.perform")(function* (
    id: string,
    request: Omit<CallRequest, "id" | "folder">,
    byAgent: boolean,
  ) {
    const { call } = request;
    const worker = yield* gateOf(id).withPermit(connect(id));
    const at = yield* Clock.currentTimeMillis;
    worker.busy += 1;
    const answer = yield* worker.send(request).pipe(
      Effect.ensuring(
        Clock.currentTimeMillis.pipe(
          Effect.map((now) => {
            worker.busy -= 1;
            worker.usedAt = now;
          }),
        ),
      ),
    );
    const text = call.op === "run" ? call.text.trim() : "";
    if (answer.op === "run" && text !== "" && call.op === "run" && call.explain === null) {
      yield* remember(id, {
        text: text.slice(0, HISTORY_TEXT),
        at,
        ms: Math.round(answer.results.reduce((total, { ms }) => total + ms, 0)),
        failed: answer.results.some(({ kind }) => kind === "error"),
        byAgent,
      });
    }
    return answer;
  });

  const mayWrite = Effect.fnUntraced(function* (stored: StoredConnection) {
    if (stored.label === "development") return true;
    const until = (yield* SubscriptionRef.get(live)).get(stored.id)?.writableUntil ?? 0;
    return until !== null && until > (yield* Clock.currentTimeMillis);
  });

  const call: Databases["Service"]["call"] = Effect.fn("Databases.call")(
    function* (input) {
      const stored = yield* known(input.id);
      if (input.call.op === "history") {
        return { op: "history" as const, entries: history.get(input.id) ?? [] };
      }
      if (
        input.confirm !== null &&
        stored.label === "production" &&
        input.confirm !== databaseConfirmName(stored)
      ) {
        return yield* failWith("run this", "That isn't the name of the database.");
      }
      return yield* perform(
        input.id,
        {
          call: input.call,
          write: yield* mayWrite(stored),
          confirmed: input.confirm !== null,
        },
        false,
      );
    },
    Effect.mapError(problem("use the database")),
  );

  const save: Databases["Service"]["save"] = Effect.fn("Databases.save")(
    function* (input) {
      const id = input.id ?? (yield* random.uuidV4());
      const before = input.id === null ? null : yield* known(input.id);
      const { password, otherDatabase, id: _, ...rest } = input;
      if (rest.folder !== null && !path.isAbsolute(rest.folder)) {
        return yield* failWith("save the connection", "Its folder has to be a full path.");
      }
      const typed = password === null ? null : Redacted.value(password);
      if (typed === "") yield* secrets.remove(secretName(id));
      else if (typed !== null) {
        yield* secrets.set(secretName(id), new TextEncoder().encode(typed));
      }
      const connection: StoredConnection = {
        ...rest,
        id,
        name: rest.name.trim(),
        otherDatabase: otherDatabase ?? before?.otherDatabase ?? null,
        passwordSaved: typed === null ? (before?.passwordSaved ?? false) : typed !== "",
      };
      yield* update((all) => ({
        ...all,
        connections:
          before === null
            ? [...all.connections, connection]
            : all.connections.map((each) => (each.id === id ? connection : each)),
      }));
      // What is open leads to the old address, and an unlock was for the old label.
      if (before !== null) {
        yield* gateOf(id).withPermit(disconnect(id));
        yield* change(id, () => ({ writableUntil: 0 }));
      }
      return { id };
    },
    Effect.mapError(problem("save the connection")),
  );

  interface Pending {
    readonly connectionId: string;
    readonly owner: string;
    readonly request: DatabaseAgentRequest;
    readonly call: DatabaseCall;
    readonly result: Deferred.Deferred<AgentAnswer, CodepitHostError>;
    answered: boolean;
  }
  const pending = new Map<string, Pending>();
  const answerRequest = Effect.fn("Databases.answerRequest")(function* (
    id: string,
    requestId: string,
    allow: boolean,
  ) {
    const asked = pending.get(requestId);
    if (asked === undefined || asked.connectionId !== id || asked.answered) {
      return yield* failWith("answer the agent", "This request has already been answered.");
    }
    asked.answered = true;
    yield* change(id, ({ requests }) => ({
      requests: requests.filter((request) => request.id !== requestId),
    }));
    if (!allow) {
      yield* Deferred.succeed(asked.result, { kind: "refused" });
      return;
    }
    yield* agentPerform(id, asked.call, true).pipe(
      Effect.map((answer): AgentAnswer => ({ kind: "answer", answer })),
      Effect.mapError(problem("use the database")),
      Effect.exit,
      Effect.flatMap((exit) => Deferred.done(asked.result, exit)),
      Effect.forkIn(layerScope),
    );
  });

  const act: Databases["Service"]["act"] = Effect.fn("Databases.act")(
    function* (input) {
      // These two name a branch or a project, not a connection.
      if (input.kind === "unlink") {
        yield* update((before) => ({
          ...before,
          links: before.links.filter(
            (each) => each.folder !== input.folder || each.branch !== input.branch,
          ),
        }));
        return {};
      }
      if (input.kind === "clear-default") {
        yield* update((before) => ({
          ...before,
          defaults: before.defaults.filter((each) => each.folder !== input.folder),
        }));
        return {};
      }
      const { id } = input;
      const stored = yield* known(id);
      switch (input.kind) {
        case "connect":
          yield* gateOf(id).withPermit(connect(id));
          break;
        case "disconnect":
          yield* disconnect(id);
          break;
        case "remove":
          yield* disconnect(id);
          yield* update(({ connections, defaults, links, queries }) => ({
            connections: connections.filter((each) => each.id !== id),
            queries: queries.filter(({ connectionId }) => connectionId !== id),
            links: links.filter(({ connectionId }) => connectionId !== id),
            defaults: defaults.filter(({ connectionId }) => connectionId !== id),
          }));
          yield* secrets.remove(secretName(id));
          history.delete(id);
          for (const asked of pending.values()) {
            if (asked.connectionId === id)
              yield* Deferred.succeed(asked.result, { kind: "refused" });
          }
          break;
        case "lock":
          yield* change(id, () => ({ writableUntil: 0 }));
          break;
        case "unlock": {
          if (stored.label === "production" && input.typed !== databaseConfirmName(stored)) {
            return yield* failWith("allow writes", "That isn't the name of the database.");
          }
          const now = yield* Clock.currentTimeMillis;
          yield* change(id, () => ({ writableUntil: now + DATABASE_UNLOCK_MINUTES * 60_000 }));
          break;
        }
        case "answer":
          yield* answerRequest(id, input.requestId, input.allow);
          break;
        case "save-query": {
          const query: DatabaseSavedQuery = {
            id: input.queryId ?? (yield* random.uuidV4()),
            connectionId: id,
            name: input.name.trim() || "Untitled",
            text: input.text,
          };
          yield* update((before) => ({
            ...before,
            queries: [...before.queries.filter((each) => each.id !== query.id), query],
          }));
          break;
        }
        case "remove-query":
          yield* update((before) => ({
            ...before,
            queries: before.queries.filter((each) => each.id !== input.queryId),
          }));
          break;
        case "link": {
          const branch = input.branch.trim();
          if (branch === "") return yield* failWith("link the branch", "The branch has no name.");
          yield* update((before) => ({
            ...before,
            links: [
              ...before.links.filter(
                (each) => each.folder !== input.folder || each.branch !== branch,
              ),
              { folder: input.folder, branch, connectionId: id },
            ],
          }));
          break;
        }
        case "set-default":
          yield* update((before) => ({
            ...before,
            defaults: [
              ...before.defaults.filter((each) => each.folder !== input.folder),
              { folder: input.folder, connectionId: id },
            ],
          }));
      }
      return {};
    },
    Effect.mapError(problem("change the connection")),
  );

  /** Agents get sessions of their own, which never stay inside a transaction. */
  const agentPerform = Effect.fn("Databases.agentPerform")(function* (
    id: string,
    asked: DatabaseCall,
    allowed: boolean,
  ) {
    const answer = yield* perform(id, { call: asked, write: allowed, confirmed: allowed }, true);
    if (answer.op === "run" && answer.transaction && asked.op === "run") {
      yield* perform(
        id,
        { call: { op: "end-session", session: asked.session }, write: false, confirmed: false },
        true,
      );
    }
    return answer;
  });
  const awaitAnswer = (requestId: string, { result }: Pending) =>
    Deferred.await(result).pipe(
      Effect.tap(() => Effect.sync(() => pending.delete(requestId))),
      Effect.timeoutOption(APPROVAL_PATIENCE),
      Effect.map(Option.getOrElse((): AgentAnswer => ({ kind: "waiting", requestId }))),
    );
  const forAgents = Effect.fnUntraced(function* (id: string) {
    const stored = yield* known(id);
    return stored.agents === "off"
      ? yield* failWith("use the database", "The user hasn't let agents use this connection.")
      : stored;
  });
  const agents: Databases["Service"]["agents"] = {
    connections: read.pipe(
      Effect.map(({ connections }) => connections.filter((each) => each.agents !== "off")),
    ),
    forBranch: Effect.fn("Databases.agents.forBranch")(function* (connections, folders) {
      const cwd = folders[0];
      const branch = cwd === undefined ? null : yield* branchOf(cwd);
      const choices = yield* SubscriptionRef.get(settings);
      return databaseForBranch(choices, connections, folders, branch)?.connection.id ?? null;
    }),
    call: Effect.fn("Databases.agents.call")(
      function* ({ id, call: asked, mayAsk, owner = "", reason }) {
        const stored = yield* forAgents(id);
        const answer = yield* agentPerform(id, asked, false).pipe(
          Effect.asSome,
          Effect.catchIf(
            (error) =>
              stored.agents === "ask" &&
              mayAsk &&
              isHostError(error) &&
              error.detail === DATABASE_LOCKED,
            () => Effect.succeedNone,
          ),
        );
        if (Option.isSome(answer)) return { kind: "answer", answer: answer.value } as const;
        const text = asked.op === "run" ? asked.text : "";
        const request: DatabaseAgentRequest = {
          id: yield* random.uuidV4(),
          text,
          reason,
          risks:
            stored.target.engine === "postgres"
              ? [...new Set(splitSql(text).flatMap(risksOf))]
              : [],
        };
        const waiting: Pending = {
          connectionId: id,
          owner,
          request,
          call: asked,
          result: yield* Deferred.make<AgentAnswer, CodepitHostError>(),
          answered: false,
        };
        pending.set(request.id, waiting);
        yield* change(id, ({ requests }) => ({ requests: [...requests, request] }));
        return yield* awaitAnswer(request.id, waiting);
      },
      Effect.mapError(problem("use the database")),
    ),
    result: Effect.fn("Databases.agents.result")(
      function* (requestId, owner) {
        const waiting = pending.get(requestId);
        if (waiting === undefined || waiting.owner !== owner) {
          return yield* failWith("read the result", "There is no such request, or it was read.");
        }
        yield* forAgents(waiting.connectionId);
        return yield* awaitAnswer(requestId, waiting);
      },
      Effect.mapError(problem("read the result")),
    ),
  };

  return Databases.of({ watch, discover, save, act, call, agents });
});

export const layer = Layer.effect(Databases, make).pipe(Layer.provide(ServerSecretStore.layer));
