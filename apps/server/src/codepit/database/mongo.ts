// Codepit: MongoDB, inside the worker process. Documents travel as extended JSON that keeps every
// number's type, so saving one changes only what the user changed.
import {
  DATABASE_LOCKED,
  type DatabaseAnswer,
  type DatabaseCall,
  type DatabaseReport,
  type DatabaseRunResult,
  type DatabaseTarget,
} from "@codepit/contracts/codepitDatabase";
import { type AbstractCursor, BSON, type Collection, type Document, MongoClient } from "mongodb";

import {
  type CallContext,
  DatabaseProblem,
  type Driver,
  failedRun,
  type OpenRequest,
  requireWrite,
  since,
  unsupported,
  withinBudget,
} from "./driver.ts";
import { readLines, writeLines } from "./lineBackup.ts";
import {
  type MongoCall,
  type MongoStatement,
  MongoTextError,
  parseMongoText,
  parseMongoValue,
} from "./mongoText.ts";

type Call<Op extends DatabaseCall["op"]> = Extract<DatabaseCall, { op: Op }>;

const { EJSON } = BSON;
const SYSTEM = new Set(["admin", "config", "local"]);
const EXPORT_DOCUMENTS = 1_000;

/** Plain JSON numbers stand for 32-bit integers and fractions; the others keep their type's name. */
function keepNumbers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(keepNumbers);
  if (typeof value !== "object" || value === null || value instanceof Date) return value;
  if (value instanceof BSON.Int32) return value.value;
  if (value instanceof BSON.Long) return { $numberLong: value.toString() };
  if (value instanceof BSON.Double) {
    return Number.isInteger(value.value) || !Number.isFinite(value.value)
      ? (EJSON.serialize(value, { relaxed: false }) as unknown)
      : value.value;
  }
  if ("_bsontype" in value || value instanceof RegExp || value instanceof Uint8Array) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, inner]) => [name, keepNumbers(inner)]),
  );
}
const write = (value: unknown) => EJSON.stringify(keepNumbers(value), { relaxed: true });

function mongoUrl(
  target: DatabaseTarget,
  password: string,
  address: { readonly host: string; readonly port: number } | null,
): string {
  const account =
    target.user === ""
      ? ""
      : `${encodeURIComponent(target.user)}${password === "" ? "" : `:${encodeURIComponent(password)}`}@`;
  const hosts =
    address !== null
      ? `${address.host}:${address.port}`
      : target.srv || target.host.includes(":")
        ? target.host
        : `${target.host}:${target.port}`;
  const options = new URLSearchParams(target.options);
  const tlsOptions = [...options.keys()].filter((name) => /^(tls|ssl)/i.test(name));
  for (const name of tlsOptions) options.delete(name);
  if (target.tls !== "off") {
    options.set("tls", "true");
    if (target.tls === "on") options.set("tlsAllowInvalidCertificates", "true");
  } else if (target.srv) options.set("tls", "false");
  if (address !== null) {
    // Its members' own addresses can't be reached from here.
    options.delete("replicaSet");
    options.set("directConnection", "true");
  }
  // Who created the account decides where it is looked up, and that is nearly always admin.
  if (target.user !== "" && !target.srv && !options.has("authSource")) {
    options.set("authSource", "admin");
  }
  const scheme = target.srv && address === null ? "mongodb+srv" : "mongodb";
  return `${scheme}://${account}${hosts}/${encodeURIComponent(target.database)}?${options.toString()}`;
}

const READS = new Set([
  "find",
  "findOne",
  "aggregate",
  "countDocuments",
  "estimatedDocumentCount",
  "count",
  "distinct",
  "getIndexes",
  "stats",
  "getCollectionNames",
]);
const READ_COMMANDS =
  /^(ping|hello|buildInfo|dbStats|collStats|listCollections|listIndexes|listDatabases|find|count|distinct|explain|serverStatus|currentOp|hostInfo|connectionStatus|top|validate)$/i;

const writesFromPipeline = (pipeline: unknown) =>
  Array.isArray(pipeline) &&
  pipeline.some(
    (stage) =>
      typeof stage === "object" && stage !== null && ("$out" in stage || "$merge" in stage),
  );

function onlyReads({ calls: [first] }: MongoStatement): boolean {
  const { name, args } = first!;
  if (name === "runCommand") {
    return READ_COMMANDS.test(Object.keys((args[0] ?? {}) as object)[0] ?? "");
  }
  return READS.has(name) && !(name === "aggregate" && writesFromPipeline(args[0]));
}

const isEmpty = (value: unknown) =>
  value === undefined || (typeof value === "object" && Object.keys(value ?? {}).length === 0);

function risksOf({ calls: [first], collection }: MongoStatement): ReadonlyArray<string> {
  const { name, args } = first!;
  if (name === "drop") return [`Drops the collection ${collection ?? ""}`];
  if (name === "dropDatabase") return ["Drops the whole database"];
  if (/^dropIndex/.test(name)) return ["Drops an index"];
  if ((name === "deleteMany" || name === "remove") && isEmpty(args[0])) {
    return ["Deletes every document of a collection"];
  }
  if (name === "updateMany" && isEmpty(args[0])) return ["Changes every document of a collection"];
  if (name === "aggregate" && writesFromPipeline(args[0])) return ["Overwrites a collection"];
  if (name === "runCommand" && !onlyReads({ calls: [first!], collection, text: "", start: 0 })) {
    return ["Runs a command that can change anything"];
  }
  return [];
}

export async function openMongo(
  { target, password }: OpenRequest,
  address: { readonly host: string; readonly port: number } | null,
): Promise<Driver> {
  const client = new MongoClient(mongoUrl(target, password, address), {
    appName: "Codepit",
    serverSelectionTimeoutMS: 15_000,
    promoteValues: false,
    maxPoolSize: 6,
  });
  await client.connect();
  const main = client.db(target.database || undefined);
  const collectionOf = ({ schema, name }: { schema: string; name: string }) =>
    client.db(schema).collection(name);

  const databases = async () => {
    const found = await client
      .db("admin")
      .admin()
      .listDatabases({ nameOnly: true, authorizedDatabases: true })
      .catch(() => ({ databases: [] }));
    const names = found.databases.map(({ name }) => name).filter((name) => !SYSTEM.has(name));
    return [...new Set(target.database ? [target.database, ...names] : names)].sort();
  };

  const catalog = async (): Promise<DatabaseAnswer> => {
    const { version } = await client.db("admin").command({ buildInfo: 1 });
    const all = await databases();
    const relations = await Promise.all(
      (target.database ? [target.database] : all).map(async (schema) => {
        const collections = await client
          .db(schema)
          .listCollections({}, { nameOnly: true, authorizedCollections: true })
          .toArray();
        return Promise.all(
          collections
            .filter(({ name }) => !name.startsWith("system."))
            .sort((a, b) => a.name.localeCompare(b.name))
            .slice(0, 500)
            .map(async ({ name, type }) => ({
              schema,
              name,
              kind: type === "view" ? ("view" as const) : ("collection" as const),
              rows:
                type === "view"
                  ? null
                  : await client
                      .db(schema)
                      .collection(name)
                      .estimatedDocumentCount()
                      .then(Number)
                      .catch(() => null),
              columns: [],
            })),
        );
      }),
    );
    return {
      op: "catalog",
      catalog: {
        version: `MongoDB ${String(version)}`,
        database: target.database,
        databases: all,
        relations: relations.flat(),
        foreignKeys: [],
        indexes: [],
      },
    };
  };

  const take = async (cursor: AbstractCursor<Document>, limit: number) => {
    const texts: string[] = [];
    try {
      while (texts.length <= limit) {
        const next = await cursor.next();
        if (next === null) break;
        texts.push(write(next));
      }
    } finally {
      await cursor.close();
    }
    const documents = withinBudget(texts.slice(0, limit), (text) => text.length);
    return { documents, more: texts.length > documents.length };
  };

  const documents = async (call: Call<"documents">): Promise<DatabaseAnswer> => {
    const collection = collectionOf(call.relation);
    const filter = parseMongoValue(call.filter, {}) as Document;
    const page = await take(
      collection
        .find(filter, { projection: parseMongoValue(call.projection, {}) as Document })
        .sort(parseMongoValue(call.sort, {}) as Record<string, 1 | -1>)
        .skip(call.offset)
        .limit(call.limit + 1)
        .maxTimeMS(30_000),
      call.limit,
    );
    const total = await (
      isEmpty(filter)
        ? collection.estimatedDocumentCount()
        : collection.countDocuments(filter, { maxTimeMS: 3_000 })
    )
      .then(Number)
      .catch(() => null);
    return { op: "documents", ...page, total };
  };

  const save = async (
    call: Call<"save-document">,
    context: CallContext,
  ): Promise<DatabaseAnswer> => {
    requireWrite(context);
    const collection = collectionOf(call.relation);
    const id = call.id === null ? null : (EJSON.parse(call.id) as never);
    const gone = new DatabaseProblem("This document isn't there anymore.");
    if (id !== null && call.was !== null) {
      const now = await collection.findOne({ _id: id });
      if (now === null) throw gone;
      if (write(now) !== call.was) {
        throw new DatabaseProblem(
          "Nothing was saved: someone else changed this document meanwhile.",
        );
      }
    }
    if (call.document === null) {
      const { deletedCount } = await collection.deleteOne({ _id: id! });
      if (Number(deletedCount) !== 1) throw gone;
      return { op: "done" };
    }
    const document = parseMongoValue(call.document, null) as Document | null;
    if (document === null || typeof document !== "object" || Array.isArray(document)) {
      throw new DatabaseProblem("A document has to be an object, written { … }.");
    }
    if (id === null) await collection.insertOne(document);
    else {
      const { _id: newId, ...fields } = document;
      if (newId !== undefined && write(newId) !== write(id)) {
        throw new DatabaseProblem("The _id of a document can't change. Add a new one instead.");
      }
      const { matchedCount } = await collection.replaceOne({ _id: id }, fields);
      if (Number(matchedCount) !== 1) throw gone;
    }
    return { op: "done" };
  };

  const chained = (cursor: AbstractCursor<Document>, calls: ReadonlyArray<MongoCall>) => {
    for (const { name, args } of calls) {
      if (name === "pretty" || name === "toArray") continue;
      if (!/^(sort|limit|skip|project|projection|hint|collation|maxTimeMS|batchSize)$/.test(name)) {
        throw new DatabaseProblem(`".${name}()" isn't supported here.`);
      }
      const method = name === "projection" ? "project" : name;
      (cursor as unknown as Record<string, (...args: ReadonlyArray<unknown>) => unknown>)[method]!(
        ...args,
      );
    }
    return cursor;
  };

  const cursorOf = (
    collection: Collection,
    [first, ...rest]: ReadonlyArray<MongoCall>,
    signal: AbortSignal,
  ): AbstractCursor<Document> | null => {
    const { name, args } = first!;
    if (name === "find") {
      const projection = args[1] as Document | undefined;
      return chained(
        collection.find((args[0] ?? {}) as Document, {
          signal,
          ...(projection === undefined ? {} : { projection }),
        }),
        rest,
      );
    }
    return name === "aggregate"
      ? chained(collection.aggregate((args[0] ?? []) as Document[], { signal }), rest)
      : null;
  };

  const runOne = async (
    statement: MongoStatement,
    limit: number,
    signal: AbortSignal,
    explain: Call<"run">["explain"],
  ): Promise<DatabaseRunResult> => {
    const start = performance.now();
    const { text, calls } = statement;
    const { name, args } = calls[0]!;
    const found = (values: ReadonlyArray<unknown>, more = false): DatabaseRunResult => ({
      kind: "documents",
      statement: text,
      documents: values.map(write),
      more,
      ms: since(start),
    });
    const said = (value: unknown): DatabaseRunResult => ({
      kind: "message",
      statement: text,
      text: typeof value === "string" ? value : write(value),
      ms: since(start),
    });
    try {
      if (statement.collection === null) {
        if (name === "runCommand") return found([await main.command(args[0] as Document)]);
        if (name === "stats") return found([await main.stats()]);
        if (name === "getCollectionNames") {
          const names = await main.listCollections({}, { nameOnly: true }).toArray();
          return found(names);
        }
        if (name === "createCollection") {
          await main.createCollection(String(args[0]), args[1] as Document);
          return said("Created");
        }
        if (name === "dropDatabase") return said(await main.dropDatabase());
        throw new DatabaseProblem(`"db.${name}()" isn't supported here.`);
      }
      const collection = main.collection(statement.collection);
      const explained = calls.findIndex((call) => call.name === "explain");
      const cursor = cursorOf(
        collection,
        explained === -1 ? calls : calls.filter((_, at) => at !== explained),
        signal,
      );
      if (cursor !== null) {
        if (explain !== null || explained !== -1) {
          const verbosity =
            explain === "analyze" || calls[explained]?.args[0] === "executionStats"
              ? "executionStats"
              : "queryPlanner";
          const { explain: ask } = cursor as unknown as {
            readonly explain: (verbosity: string) => Promise<Document>;
          };
          return found([await ask.call(cursor, verbosity)]);
        }
        const page = await take(cursor, limit);
        return { kind: "documents", statement: text, ...page, ms: since(start) };
      }
      if (explain !== null) throw new DatabaseProblem("Only find and aggregate can be explained.");
      if (calls.length > 1) {
        throw new DatabaseProblem(`".${calls[1]!.name}()" isn't supported here.`);
      }
      switch (name) {
        case "findOne": {
          const one = await collection.findOne((args[0] ?? {}) as Document, {
            signal,
            ...(args[1] === undefined ? {} : { projection: args[1] as Document }),
          });
          return one === null ? said("No document matches.") : found([one]);
        }
        case "count":
        case "countDocuments":
          return said(await collection.countDocuments((args[0] ?? {}) as Document, { signal }));
        case "estimatedDocumentCount":
          return said(await collection.estimatedDocumentCount());
        case "distinct":
          return said(await collection.distinct(String(args[0]), (args[1] ?? {}) as Document));
        case "getIndexes":
          return found(await collection.indexes());
        case "stats":
          return found(
            await collection.aggregate([{ $collStats: { storageStats: {} } }]).toArray(),
          );
        case "insertOne":
        case "insertMany":
        case "updateOne":
        case "updateMany":
        case "replaceOne":
        case "deleteOne":
        case "deleteMany":
        case "createIndex":
        case "dropIndex":
        case "dropIndexes":
        case "drop":
        case "findOneAndUpdate":
        case "findOneAndDelete":
        case "bulkWrite": {
          const method = (
            collection as unknown as Record<string, (...args: ReadonlyArray<unknown>) => unknown>
          )[name]!;
          return said((await method.apply(collection, [...args])) ?? "Done");
        }
        default:
          throw new DatabaseProblem(`".${name}()" isn't supported here.`);
      }
    } catch (error) {
      return failedRun(text, start, error);
    }
  };

  const running = new Map<string, AbortController>();
  const run = async (call: Call<"run">, context: CallContext): Promise<DatabaseAnswer> => {
    let statements: ReadonlyArray<MongoStatement>;
    try {
      statements = parseMongoText(call.text);
    } catch (error) {
      if (!(error instanceof MongoTextError)) throw error;
      const result = failedRun(call.text, performance.now(), error, error.position);
      return { op: "run", results: [result], transaction: false };
    }
    if (!context.write && !statements.every(onlyReads)) throw new DatabaseProblem(DATABASE_LOCKED);
    if (!context.confirmed) {
      const risks = [...new Set(statements.flatMap(risksOf))];
      if (risks.length > 0) return { op: "confirm", risks };
    }
    const abort = new AbortController();
    running.set(call.run, abort);
    const results: DatabaseRunResult[] = [];
    try {
      for (const statement of statements) {
        const result = await runOne(statement, call.limit, abort.signal, call.explain);
        results.push(result);
        if (result.kind === "error" || abort.signal.aborted) break;
      }
    } finally {
      running.delete(call.run);
    }
    return { op: "run", results, transaction: false };
  };

  const exports = new Map<string, AbstractCursor<Document>>();
  const exportDocuments = async (call: Call<"export">): Promise<DatabaseAnswer> => {
    const { step } = call;
    if (step.kind === "close") {
      await exports.get(call.export)?.close();
      exports.delete(call.export);
      return { op: "done" };
    }
    if (step.kind === "rows") {
      const filter = parseMongoValue(step.where, {}) as Document;
      exports.set(call.export, collectionOf(step.relation).find(filter));
    } else if (step.kind === "text") {
      const [only, ...others] = parseMongoText(step.text);
      const cursor =
        only?.collection == null || others.length > 0 || !onlyReads(only)
          ? null
          : cursorOf(main.collection(only.collection), only.calls, new AbortController().signal);
      if (cursor === null) {
        throw new DatabaseProblem("Only a single find or aggregate can be exported.");
      }
      exports.set(call.export, cursor);
    }
    const cursor = exports.get(call.export);
    if (cursor === undefined) throw new DatabaseProblem("This export has ended.");
    const rows: Array<[string]> = [];
    let done = false;
    while (rows.length < EXPORT_DOCUMENTS) {
      const next = await cursor.next();
      if (next === null) {
        done = true;
        exports.delete(call.export);
        break;
      }
      rows.push([write(next)]);
    }
    return { op: "export", columns: [{ name: "document", type: "document" }], rows, done };
  };

  const imports = new Map<string, unknown[]>();
  const importDocuments = async (
    call: Call<"import">,
    context: CallContext,
  ): Promise<DatabaseAnswer> => {
    const { step } = call;
    const collection = collectionOf(call.relation);
    const undo = async () => {
      const added = imports.get(call.import) ?? [];
      imports.delete(call.import);
      for (let at = 0; at < added.length; at += 10_000) {
        await collection.deleteMany({ _id: { $in: added.slice(at, at + 10_000) as never[] } });
      }
    };
    requireWrite(context);
    if (step.kind === "abort") await undo();
    else if (step.kind === "commit") imports.delete(call.import);
    else {
      const added = imports.get(call.import) ?? [];
      imports.set(call.import, added);
      try {
        const texts = step.rows.map(([text]) => parseMongoValue(text ?? "", {}) as Document);
        const kept = texts.map((document) =>
          "_id" in document ? document : { _id: new BSON.ObjectId(), ...document },
        );
        // One that is there already isn't this import's to remove.
        const clash = await collection.findOne({ _id: { $in: kept.map(({ _id }) => _id) } });
        if (clash !== null) {
          throw new DatabaseProblem(`There already is a document with _id ${write(clash._id)}.`);
        }
        added.push(...kept.map(({ _id }) => _id));
        await collection.insertMany(kept);
      } catch (error) {
        await undo();
        throw error;
      }
    }
    return { op: "done" };
  };

  const reportOf = (title: string, rows: ReadonlyArray<Document>): DatabaseReport => {
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    return {
      title,
      note: null,
      columns,
      rows: rows.map((row) =>
        columns.map((name) => {
          const value: unknown = row[name];
          if (value === undefined || value === null) return null;
          return typeof value === "string" ? value : write(value);
        }),
      ),
      stop: null,
    };
  };
  const megabytes = (bytes: unknown) => `${(Number(bytes ?? 0) / 1_048_576).toFixed(1)} MB`;
  const sizeOf = async (collection: Collection) => {
    const [found] = await collection.aggregate([{ $collStats: { storageStats: {} } }]).toArray();
    const stats = (found?.storageStats ?? {}) as Document;
    return {
      Documents: String(stats.count ?? ""),
      Data: megabytes(stats.size),
      "On disk": megabytes(stats.storageSize),
      Indexes: megabytes(stats.totalIndexSize),
    };
  };

  const table = async (call: Call<"table">): Promise<DatabaseAnswer> => {
    const collection = collectionOf(call.relation);
    const [indexes, sample, size] = await Promise.all([
      collection.indexes().catch(() => []),
      collection.aggregate([{ $sample: { size: 200 } }]).toArray(),
      sizeOf(collection).catch(() => null),
    ]);
    const fields = new Map<string, { count: number; types: Set<string> }>();
    const look = (document: Document, prefix: string) => {
      for (const [name, value] of Object.entries(document) as Array<[string, unknown]>) {
        const path = `${prefix}${name}`;
        const known = fields.get(path) ?? { count: 0, types: new Set() };
        fields.set(path, known);
        known.count += 1;
        const type =
          value === null
            ? "null"
            : Array.isArray(value)
              ? "array"
              : value instanceof Date
                ? "date"
                : typeof value === "object" && "_bsontype" in value
                  ? String(value._bsontype)
                  : typeof value;
        known.types.add(type);
        if (type === "object" && prefix.split(".").length < 4) {
          look(value as Document, `${path}.`);
        }
      }
    };
    for (const document of sample) look(document, "");
    return {
      op: "table",
      definition: "",
      reports: [
        {
          title: "Fields",
          note: `Seen in ${sample.length} random documents.`,
          columns: ["Name", "Type", "In"],
          rows: [...fields].map(([name, { count, types }]) => [
            name,
            [...types].join(" or "),
            `${Math.round((count / sample.length) * 100)}%`,
          ]),
          stop: null,
        },
        reportOf(
          "Indexes",
          indexes.map(({ name, key, v: _version, ...rest }) => ({
            Name: name,
            Fields: key,
            Options: rest,
          })),
        ),
        ...(size === null ? [] : [reportOf("Size", [size])]),
      ],
    };
  };

  const activity = async (): Promise<DatabaseAnswer> => {
    const admin = client.db("admin");
    const operations = await admin
      .aggregate([{ $currentOp: { allUsers: true, idleConnections: false } }])
      .toArray()
      .catch(() => admin.aggregate([{ $currentOp: {} }]).toArray())
      .catch(() => null);
    const shown = (operations ?? []).filter(({ ns, op }) => op !== "none" && ns !== "");
    const collections = await main.listCollections({ type: "collection" }).toArray();
    const sizes = await Promise.all(
      collections.slice(0, 100).map(async ({ name }) => {
        const size = await sizeOf(main.collection(name)).catch(() => null);
        return { Collection: name, ...size };
      }),
    );
    return {
      op: "activity",
      reports: [
        {
          ...reportOf(
            "Running operations",
            shown.map((each) => ({
              Id: String(each.opid),
              Kind: each.op,
              Collection: each.ns,
              Seconds: String(each.secs_running ?? 0),
              Client: each.client ?? each.appName ?? null,
              Command: each.command,
            })),
          ),
          note: operations === null ? "This account may not see them." : null,
          stop: shown.map(({ opid }) => write(opid)),
        },
        reportOf("Collections", sizes),
      ],
    };
  };

  return {
    call: async (call, context) => {
      switch (call.op) {
        case "catalog":
          return catalog();
        case "table":
          return table(call);
        case "documents":
          return documents(call);
        case "save-document":
          return save(call, context);
        case "run":
          return run(call, context);
        case "cancel":
          running.get(call.run)?.abort();
          return { op: "done" };
        case "end-session":
          return { op: "done" };
        case "export":
          return exportDocuments(call);
        case "import":
          return importDocuments(call, context);
        case "activity":
          return activity();
        case "stop":
          requireWrite(context);
          await client.db("admin").command({ killOp: 1, op: EJSON.parse(call.target) as unknown });
          return { op: "done" };
        default:
          return unsupported(call);
      }
    },
    backupExtension: ".mongo.jsonl.gz",
    backup: async (file) => {
      if (target.database === "") throw new DatabaseProblem("Pick one database to back up.");
      const lines = async function* () {
        for (const { name, options } of await main
          .listCollections({ type: "collection" }, { nameOnly: false })
          .toArray()) {
          if (name.startsWith("system.")) continue;
          const collection = main.collection(name);
          const indexes = await collection.indexes();
          yield {
            collection: name,
            about: EJSON.stringify({ options, indexes }, { relaxed: false }),
          };
          for await (const document of collection.find()) {
            yield EJSON.stringify(document, { relaxed: false });
          }
        }
      };
      await writeLines(file, lines());
    },
    restore: async (file) => {
      let collection: Collection | null = null;
      let waiting: Document[] = [];
      let indexes: ReadonlyArray<Document> = [];
      const flush = async () => {
        if (collection !== null && waiting.length > 0) await collection.insertMany(waiting);
        waiting = [];
      };
      const finish = async () => {
        await flush();
        for (const { key, v: _version, ...options } of indexes) {
          if (options.name !== "_id_") {
            await collection?.createIndex(key as Record<string, 1>, options);
          }
        }
      };
      for await (const line of readLines(file)) {
        if (typeof line === "string") {
          waiting.push(EJSON.parse(line, { relaxed: false }) as Document);
          if (waiting.length >= 1_000) await flush();
          continue;
        }
        await finish();
        const { collection: name, about } = line as { collection: string; about: string };
        const parsed = EJSON.parse(about) as { options: Document; indexes: Document[] };
        await main
          .collection(name)
          .drop()
          .catch(() => undefined);
        collection = await main.createCollection(name, parsed.options);
        ({ indexes } = parsed);
      }
      await finish();
    },
    close: () => client.close(),
  };
}
