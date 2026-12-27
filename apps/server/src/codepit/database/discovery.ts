// Codepit: reads database addresses out of `.env` files and Docker containers.
import type {
  DatabaseEngine,
  DatabaseLabel,
  DatabaseTarget,
} from "@codepit/contracts/codepitDatabase";
import {
  type DatabaseAddress,
  DEFAULT_PORT,
  isLocalHost,
  isPrivateHost,
  parseDatabaseUrl,
} from "@codepit/shared/databaseUrl";

export interface FoundAddress extends DatabaseAddress {
  /** The variable with the URL, or the prefix that a group of variables shares. */
  readonly key: string;
}

/** Replaces `$NAME` and `${NAME:-default}` as dotenv tools do. */
function expand(values: Readonly<Record<string, string | undefined>>) {
  const read = (name: string, depth: number): string =>
    (values[name] ?? "").replace(
      /(\\)?\$(?:\{([A-Za-z_]\w*)(?::?-([^}]*))?\}|([A-Za-z_]\w*))/g,
      (whole, escaped: string | undefined, braced?: string, byDefault?: string, plain?: string) => {
        const inner = braced ?? plain!;
        // A password may well contain a dollar sign.
        if (escaped !== undefined) return whole.slice(1);
        if (values[inner] === undefined) return byDefault ?? whole;
        return depth > 8 ? "" : read(inner, depth + 1) || (byDefault ?? "");
      },
    );
  return (name: string) => read(name, 0);
}

const HOST = /^(.*?)_?HOST(?:NAME)?$/;
const engineNamed = (text: string): DatabaseEngine | null => {
  if (/postgres|(^|_)pg(_|$)|psql|timescale|supabase/i.test(text)) return "postgres";
  if (/mongo/i.test(text)) return "mongodb";
  return /redis|valkey/i.test(text) ? "redis" : null;
};

export function databasesInEnv(
  values: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<FoundAddress> {
  const read = expand(values);
  const names = Object.keys(values);
  const urls = names.flatMap((key): FoundAddress[] => {
    const found = parseDatabaseUrl(read(key));
    return found === null ? [] : [{ key, ...found }];
  });
  const groups = names.flatMap((name): FoundAddress[] => {
    const prefix = HOST.exec(name)?.[1];
    if (prefix === undefined || prefix === "") return [];
    const first = (...endings: ReadonlyArray<string>) => {
      for (const ending of endings) {
        // PGHOST, but DB_HOST.
        for (const joined of [`${prefix}_${ending}`, `${prefix}${ending}`]) {
          const value = values[joined] === undefined ? "" : read(joined);
          if (value !== "") return value;
        }
      }
      return "";
    };
    const host = read(name);
    if (host === "" || host.includes("/")) return [];
    const port = Number(first("PORT")) || null;
    const kind = first("ENGINE", "CONNECTION", "DIALECT", "TYPE", "DRIVER", "CLIENT");
    if (/mysql|maria|sqlite|mssql|sqlserver|oracle/i.test(kind)) return [];
    const engine =
      engineNamed(kind) ??
      engineNamed(prefix) ??
      // Nothing says which kind it is: PostgreSQL, unless the port is one of the other SQL servers'.
      (/(^|_)(DB|DATABASE|SQL)$/.test(prefix) && !/^(33\d\d|1433|1521)$/.test(String(port))
        ? "postgres"
        : null);
    if (engine === null) return [];
    const target: DatabaseTarget = {
      engine,
      host,
      port: port ?? DEFAULT_PORT[engine],
      database:
        engine === "redis"
          ? (/^\d+$/.exec(first("DB", "DATABASE"))?.[0] ?? "")
          : first("DATABASE", "DB", "DBNAME", "DATABASE_NAME", "DB_NAME", "NAME"),
      user: first("USER", "USERNAME", "ROOT_USERNAME", "DB_USER"),
      tls: engine === "postgres" && !isPrivateHost(host) ? "on" : "off",
      srv: false,
      options: "",
      ssh: null,
    };
    return [{ key: prefix, target, password: first("PASSWORD", "PASS", "PWD", "ROOT_PASSWORD") }];
  });
  // Most files give the same database both ways.
  const seen = new Set<string>();
  return [...urls, ...groups].filter(({ target }) => {
    const same = [target.engine, target.host, target.port, target.database].join("|");
    if (seen.has(same)) return false;
    seen.add(same);
    return true;
  });
}

export function guessLabel(place: string, target: DatabaseTarget): DatabaseLabel {
  const text = `${place} ${target.host} ${target.database}`;
  if (/(^|[^a-z])(prod|production|live)([^a-z]|$)/i.test(text)) return "production";
  if (/(^|[^a-z])(stag|staging|preprod|uat|qa)([^a-z]|$)/i.test(text)) return "staging";
  // Somewhere on the internet and nothing says what it is: writing has to be allowed first.
  return isPrivateHost(target.host) ? "development" : "staging";
}

export interface DatabaseContainer {
  readonly name: string;
  readonly service: string | null;
  readonly folder: string | null;
  readonly project: string | null;
  readonly address: DatabaseAddress;
  readonly published: number | null;
}

const IMAGES: ReadonlyArray<readonly [RegExp, DatabaseEngine]> = [
  [/(^|\/)(postgres|postgis|timescaledb(-ha)?|pgvector|supabase\/postgres)(:|@|$)/, "postgres"],
  [/(^|\/)(mongo|mongodb|mongodb-community-server|mongodb-atlas-local)(:|@|$)/, "mongodb"],
  [/(^|\/)(redis|valkey|redis-stack|redis-stack-server|keydb|dragonfly)(:|@|$)/, "redis"],
];

interface Inspected {
  readonly Name?: string;
  readonly Args?: ReadonlyArray<string> | null;
  readonly Config?: {
    readonly Image?: string;
    readonly Env?: ReadonlyArray<string> | null;
    readonly Labels?: Readonly<Record<string, string>> | null;
  };
  readonly NetworkSettings?: {
    readonly Ports?: Readonly<
      Record<string, ReadonlyArray<{ readonly HostPort?: string }> | null>
    > | null;
    readonly Networks?: Readonly<Record<string, { readonly IPAddress?: string }>> | null;
  };
  readonly HostConfig?: { readonly NetworkMode?: string };
}

/** Takes what `docker inspect` prints for running containers. */
export function databaseContainers(json: string): ReadonlyArray<DatabaseContainer> {
  return (JSON.parse(json) as ReadonlyArray<Inspected>).flatMap((each): DatabaseContainer[] => {
    const image = each.Config?.Image ?? "";
    const engine = IMAGES.find(([pattern]) => pattern.test(image))?.[1];
    if (engine === undefined) return [];
    const env = new Map(
      (each.Config?.Env ?? []).map((pair) => {
        const at = pair.indexOf("=");
        return [pair.slice(0, at), pair.slice(at + 1)] as const;
      }),
    );
    const args = each.Args ?? [];
    const flag = (name: string) => {
      const at = args.indexOf(name);
      return at === -1 ? undefined : args[at + 1];
    };
    const inner =
      Number(flag("--port") ?? flag("-p") ?? DEFAULT_PORT[engine]) || DEFAULT_PORT[engine];
    const published =
      Number(each.NetworkSettings?.Ports?.[`${inner}/tcp`]?.[0]?.HostPort ?? 0) || null;
    const own = Object.values(each.NetworkSettings?.Networks ?? {}).find(
      ({ IPAddress: address }) => address,
    )?.IPAddress;
    const onHost = published !== null || each.HostConfig?.NetworkMode === "host" || !own;
    const user =
      engine === "postgres"
        ? (env.get("POSTGRES_USER") ?? "postgres")
        : (env.get("MONGO_INITDB_ROOT_USERNAME") ?? "");
    const password =
      engine === "postgres"
        ? env.get("POSTGRES_PASSWORD")
        : engine === "mongodb"
          ? env.get("MONGO_INITDB_ROOT_PASSWORD")
          : (flag("--requirepass") ??
            /--requirepass[ =]+["']?([^"'\s]+)/.exec(args.join(" "))?.[1] ??
            env.get("REDIS_PASSWORD"));
    const labels = each.Config?.Labels ?? {};
    return [
      {
        name: (each.Name ?? "").replace(/^\//, ""),
        service: labels["com.docker.compose.service"] ?? null,
        folder: labels["com.docker.compose.project.working_dir"] ?? null,
        project: labels["com.docker.compose.project"] ?? null,
        published,
        address: {
          password: password ?? "",
          target: {
            engine,
            host: onHost ? "127.0.0.1" : own,
            port: published ?? inner,
            database:
              engine === "postgres"
                ? (env.get("POSTGRES_DB") ?? user)
                : engine === "mongodb"
                  ? (env.get("MONGO_INITDB_DATABASE") ?? "")
                  : "0",
            user,
            tls: "off",
            srv: false,
            options: "",
            ssh: null,
          },
        },
      },
    ];
  });
}

const holds = (parent: string, child: string) =>
  child === parent || child.startsWith(`${parent.replace(/\/+$/, "")}/`);
export const related = (one: string, other: string) => holds(one, other) || holds(other, one);

/** The container an address means: by its port on this machine, or by its name inside Compose. */
export function containerAt(
  { engine, host, port }: DatabaseTarget,
  folder: string | null,
  containers: ReadonlyArray<DatabaseContainer>,
): DatabaseContainer | null {
  const same = containers.filter(({ address }) => address.target.engine === engine);
  if (isLocalHost(host)) return same.find(({ published }) => published === port) ?? null;
  if (host.includes(".")) {
    return same.find(({ address: { target } }) => target.host === host) ?? null;
  }
  const named = same.filter(({ name, service }) => host === service || host === name);
  const own = named.find(
    (each) => folder !== null && each.folder !== null && related(folder, each.folder),
  );
  // Another project's "db" is a different database, unless it is the only name it can mean.
  return own ?? named.find(({ name }) => name === host) ?? null;
}
