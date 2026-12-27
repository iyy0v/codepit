// oxlint-disable effecttsgo/global-date -- Runs in the database worker, a plain Node process without an Effect runtime.
// Codepit: Redis, inside the worker process.
import {
  DATABASE_LOCKED,
  type DatabaseAnswer,
  type DatabaseCall,
  type DatabaseReport,
  type DatabaseRunResult,
} from "@codepit/contracts/codepitDatabase";
import { Redis } from "ioredis";

import {
  type CallContext,
  DatabaseProblem,
  type Driver,
  failedRun,
  type OpenRequest,
  requireWrite,
  since,
  unsupported,
} from "./driver.ts";
import { readLines, writeLines } from "./lineBackup.ts";
import { showReply, splitArguments } from "@codepit/shared/redisText";

type Call<Op extends DatabaseCall["op"]> = Extract<DatabaseCall, { op: Op }>;

const PAGE = 300;
const SHOWN = 1_000;
/** They change the connection that everything here shares, or never answer. */
const REFUSED =
  /^(select|multi|exec|discard|watch|unwatch|monitor|p?subscribe|ssubscribe|auth|hello|reset|quit|sync|psync|readonly|readwrite|asking)$/i;

function risksOf([name = "", second = ""]: ReadonlyArray<string>): ReadonlyArray<string> {
  const command = `${name} ${second}`.toLowerCase();
  if (/^flush(all|db)\b/.test(command)) return ["Deletes every key"];
  if (/^shutdown\b/.test(command)) return ["Stops the server"];
  if (/^(config set|config rewrite|debug|replicaof|slaveof|failover|cluster)\b/.test(command)) {
    return ["Changes how the server runs"];
  }
  if (/^(eval|evalsha|fcall|function|script)\b/.test(command)) {
    return ["Runs code that can change anything"];
  }
  return /^keys\b/.test(command) ? ["Blocks the server while it goes through every key"] : [];
}

const pairs = (flat: ReadonlyArray<string>) =>
  flat.flatMap((name, at) => (at % 2 === 0 ? [[name, flat[at + 1] ?? ""]] : []));

export async function openRedis(
  { target, password }: OpenRequest,
  address: { readonly host: string; readonly port: number },
): Promise<Driver> {
  const database = Number(target.database || "0");
  if (!Number.isInteger(database)) throw new DatabaseProblem("A Redis database is a number.");
  const client = new Redis({
    host: address.host,
    port: address.port,
    db: database,
    ...(target.user === "" ? {} : { username: target.user }),
    ...(password === "" ? {} : { password }),
    ...(target.tls === "off"
      ? {}
      : { tls: { servername: target.host, rejectUnauthorized: target.tls === "verify" } }),
    connectionName: "Codepit",
    connectTimeout: 15_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    retryStrategy: () => null,
  });
  let reason: Error | undefined;
  client.on("error", (error: Error) => {
    reason = error;
  });
  await client.connect().catch((error: unknown) => {
    // Its own error only says that the connection closed.
    throw reason ?? error;
  });
  const send = async (args: ReadonlyArray<string>): Promise<unknown> => {
    if (client.status === "end") await client.connect();
    return client.call(args[0]!, ...args.slice(1));
  };

  const flags = new Map<string, ReadonlySet<string>>();
  const onlyReads = async ([name = "", second = ""]: ReadonlyArray<string>) => {
    const command = name.toLowerCase();
    if (/^(ping|echo|time|info|dbsize|lastsave|command|role|lolwut)$/.test(command)) return true;
    if (/^(config|client|slowlog|latency|memory|acl|cluster|object|xinfo|pubsub)$/.test(command)) {
      return /^(get|list|info|id|getname|len|latest|history|doctor|stats|usage|whoami|cat|nodes|slots|encoding|idletime|freq|refcount|stream|groups|consumers|channels|numsub|numpat|help)$/i.test(
        second,
      );
    }
    if (!flags.has(command)) {
      const [info] = (await client.call("COMMAND", "INFO", command)) as [
        [string, number, string[]] | null,
      ];
      flags.set(command, new Set(info?.[2]));
    }
    // Redis itself explains best that a command doesn't exist.
    return flags.get(command)!.size === 0 || flags.get(command)!.has("readonly");
  };

  const info = async () => {
    const text = await client.info();
    return new Map(
      text.split(/\r?\n/).flatMap((line): Array<[string, string]> => {
        const at = line.indexOf(":");
        return at === -1 ? [] : [[line.slice(0, at), line.slice(at + 1)]];
      }),
    );
  };

  const keys = async (call: Call<"keys">): Promise<DatabaseAnswer> => {
    const names: string[] = [];
    let { cursor } = call;
    // A pattern that matches little would otherwise answer with nothing many times over.
    for (let round = 0; round < 40; round += 1) {
      const [next, found] = await client.scan(cursor, "MATCH", call.pattern || "*", "COUNT", 1_000);
      names.push(...found);
      cursor = next;
      if (cursor === "0" || names.length >= PAGE) break;
    }
    const unique = [...new Set(names)];
    const pipeline = client.pipeline();
    for (const name of unique) pipeline.type(name).ttl(name);
    const replies = (await pipeline.exec()) ?? [];
    return {
      op: "keys",
      cursor,
      total: await client.dbsize(),
      keys: unique.flatMap((name, at) => {
        const type = String(replies[at * 2]?.[1]);
        const ttl = Number(replies[at * 2 + 1]?.[1]);
        // Expired since the scan.
        return type === "none" ? [] : [{ name, type, ttl: ttl < 0 ? null : ttl }];
      }),
    };
  };

  const key = async ({ key: name }: Call<"key">): Promise<DatabaseAnswer> => {
    const type = await client.type(name);
    if (type === "none") throw new DatabaseProblem("This key isn't there anymore.");
    const ttl = await client.ttl(name);
    const bytes = await client.memory("USAGE", name).catch(() => null);
    const read = async (): Promise<[ReadonlyArray<string>, string[][], number | null]> => {
      switch (type) {
        case "string":
          return [["Value"], [[(await client.get(name)) ?? ""]], await client.strlen(name)];
        case "hash": {
          const [, found] = await client.hscan(name, 0, "COUNT", SHOWN);
          return [["Field", "Value"], pairs(found), await client.hlen(name)];
        }
        case "list": {
          const found = await client.lrange(name, 0, SHOWN - 1);
          return [
            ["Index", "Value"],
            found.map((each, at) => [`${at}`, each]),
            await client.llen(name),
          ];
        }
        case "set": {
          const [, found] = await client.sscan(name, 0, "COUNT", SHOWN);
          return [["Member"], found.map((each) => [each]), await client.scard(name)];
        }
        case "zset": {
          const found = await client.zrange(name, 0, SHOWN - 1, "WITHSCORES");
          return [["Member", "Score"], pairs(found), await client.zcard(name)];
        }
        case "stream": {
          const found = await client.xrevrange(name, "+", "-", "COUNT", SHOWN);
          return [
            ["Id", "Fields"],
            found.map(([id, fields]) => [id, JSON.stringify(Object.fromEntries(pairs(fields)))]),
            await client.xlen(name),
          ];
        }
        default:
          return [["Value"], [["This type can only be read with commands."]], null];
      }
    };
    const [columns, rows, length] = await read();
    return {
      op: "key",
      key: { name, type, ttl: ttl < 0 ? null : ttl },
      bytes,
      length,
      columns,
      rows: rows.slice(0, SHOWN),
    };
  };

  const check = async (commands: ReadonlyArray<ReadonlyArray<string>>, context: CallContext) => {
    for (const args of commands) {
      if (REFUSED.test(args[0] ?? "")) {
        throw new DatabaseProblem(`${args[0]!.toUpperCase()} doesn't work here.`);
      }
      if (!context.write && !(await onlyReads(args))) throw new DatabaseProblem(DATABASE_LOCKED);
    }
    return context.confirmed ? [] : [...new Set(commands.flatMap(risksOf))];
  };

  const run = async (call: Call<"run">, context: CallContext): Promise<DatabaseAnswer> => {
    const lines = call.text.split("\n").filter((line) => !/^\s*(#.*)?$/.test(line));
    const commands = lines.map((line) => {
      const args = splitArguments(line);
      if (args === null) throw new DatabaseProblem(`A quote isn't closed: ${line}`);
      return args;
    });
    const risks = await check(commands, context);
    if (risks.length > 0) return { op: "confirm", risks };
    const results: DatabaseRunResult[] = [];
    for (const [at, args] of commands.entries()) {
      const start = performance.now();
      const statement = lines[at]!.trim();
      try {
        const text = showReply(await send(args)).slice(0, 1_000_000);
        results.push({ kind: "message", statement, text, ms: since(start) });
      } catch (error) {
        results.push(failedRun(statement, start, error));
        break;
      }
    }
    return { op: "run", results, transaction: false };
  };

  const activity = async (): Promise<DatabaseAnswer> => {
    const about = await info();
    const facts = [
      ["Version", about.get("redis_version")],
      ["Memory", about.get("used_memory_human")],
      ["Memory limit", about.get("maxmemory_human")],
      ["When full", about.get("maxmemory_policy")],
      ["Clients", about.get("connected_clients")],
      ["Commands per second", about.get("instantaneous_ops_per_sec")],
      ["Found", about.get("keyspace_hits")],
      ["Not found", about.get("keyspace_misses")],
      ["Expired", about.get("expired_keys")],
      ["Evicted", about.get("evicted_keys")],
      ["Role", about.get("role")],
      ["Running for", `${about.get("uptime_in_days") ?? "0"} days`],
    ];
    const clients = String(await client.client("LIST"))
      .trim()
      .split("\n")
      .map(
        (line) => new Map(line.split(" ").map((part) => part.split("=", 2) as [string, string])),
      );
    const slow = (await client.slowlog("GET", 50)) as Array<[number, number, number, string[]]>;
    const reports: DatabaseReport[] = [
      {
        title: "Server",
        note: null,
        columns: ["What", "Value"],
        rows: facts.map(([name, value]) => [name!, value ?? null]),
        stop: null,
      },
      {
        title: "Clients",
        note: null,
        columns: ["Name", "Address", "Database", "Last command", "Idle seconds"],
        rows: clients.map((each) =>
          ["name", "addr", "db", "cmd", "idle"].map((name) => each.get(name) ?? null),
        ),
        stop: clients.map((each) =>
          each.get("name") === "Codepit" ? null : (each.get("id") ?? null),
        ),
      },
      {
        title: "Slowest commands",
        note: null,
        columns: ["When", "ms", "Command"],
        rows: slow
          .toSorted((a, b) => b[2] - a[2])
          .map(([, at, micros, args]) => [
            new Date(at * 1_000).toISOString().replace("T", " ").slice(0, 19),
            (micros / 1_000).toFixed(2),
            args.join(" ").slice(0, 2_000),
          ]),
        stop: null,
      },
    ];
    return { op: "activity", reports };
  };

  return {
    call: async (call, context) => {
      switch (call.op) {
        case "catalog": {
          const about = await info();
          return {
            op: "catalog",
            catalog: {
              version: `Redis ${about.get("redis_version") ?? ""}`,
              database: String(database),
              databases: [
                ...new Set([
                  String(database),
                  ...[...about.keys()].flatMap((name) => /^db(\d+)$/.exec(name)?.[1] ?? []),
                ]),
              ].sort((a, b) => Number(a) - Number(b)),
              relations: [],
              foreignKeys: [],
              indexes: [],
            },
          };
        }
        case "keys":
          return keys(call);
        case "key":
          return key(call);
        case "command": {
          if (call.args.length === 0) throw new DatabaseProblem("There is no command.");
          const risks = await check([call.args], context);
          if (risks.length > 0) return { op: "confirm", risks };
          return { op: "command", text: showReply(await send(call.args)).slice(0, 1_000_000) };
        }
        case "run":
          return run(call, context);
        case "cancel":
        case "end-session":
          return { op: "done" };
        case "activity":
          return activity();
        case "stop":
          requireWrite(context);
          await client.call("CLIENT", "KILL", "ID", call.target);
          return { op: "done" };
        default:
          return unsupported(call);
      }
    },
    backupExtension: ".redis.jsonl.gz",
    backup: async (file) => {
      const lines = async function* () {
        for await (const names of client.scanStream({ count: 500 }) as AsyncIterable<string[]>) {
          const pipeline = client.pipeline();
          for (const name of names) pipeline.dumpBuffer(name).pttl(name);
          const replies = (await pipeline.exec()) ?? [];
          for (const [at, name] of names.entries()) {
            const value = replies[at * 2]?.[1];
            if (!Buffer.isBuffer(value)) continue;
            const ttl = Number(replies[at * 2 + 1]?.[1]);
            yield [name, Math.max(0, ttl), value.toString("base64")];
          }
        }
      };
      await writeLines(file, lines());
    },
    restore: async (file) => {
      for await (const line of readLines(file)) {
        const [name, ttl, value] = line as [string, number, string];
        await client.restore(name, ttl, Buffer.from(value, "base64"), "REPLACE");
      }
    },
    close: async () => {
      client.disconnect();
    },
  };
}
