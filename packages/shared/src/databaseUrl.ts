// Codepit: where a database is, read from the URL that programs use for it.
import type { DatabaseEngine, DatabaseTarget } from "@codepit/contracts/codepitDatabase";

export interface DatabaseAddress {
  readonly target: DatabaseTarget;
  readonly password: string;
}
export const DEFAULT_PORT: Record<DatabaseEngine, number> = {
  postgres: 5432,
  mongodb: 27017,
  redis: 6379,
};

export const isLocalHost = (host: string) =>
  /^(localhost|127(\.\d+){3}|::1|\[::1\]|0\.0\.0\.0|host\.docker\.internal)$/i.test(host);
/** Only reachable from this machine or its network. */
export const isPrivateHost = (host: string) =>
  isLocalHost(host) ||
  !host.includes(".") ||
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const SCHEMES: Record<string, DatabaseEngine> = {
  postgres: "postgres",
  postgresql: "postgres",
  postgis: "postgres",
  mongodb: "mongodb",
  "mongodb+srv": "mongodb",
  redis: "redis",
  rediss: "redis",
  valkey: "redis",
  valkeys: "redis",
};

/** Not `URL`, which refuses MongoDB's lists of hosts and the odd passwords people don't encode. */
export function parseDatabaseUrl(url: string): DatabaseAddress | null {
  const parts =
    /^(?:jdbc:)?([a-z][a-z0-9+]*):\/\/(?:([^/?#]*)@)?([^/?#@]*)(?:\/([^?#]*))?(?:\?([^#]*))?$/i.exec(
      url.trim(),
    );
  if (parts === null) return null;
  const [, rawScheme = "", account = "", hosts = "", path = "", query = ""] = parts;
  const scheme = rawScheme.toLowerCase();
  // SQLAlchemy names its driver in the scheme, as in `postgresql+asyncpg`.
  const engine = SCHEMES[scheme] ?? SCHEMES[scheme.replace(/\+.*$/, "")];
  if (engine === undefined || hosts === "") return null;
  const srv = scheme === "mongodb+srv";
  const colon = account.indexOf(":");
  const options = new URLSearchParams(query);
  const user = decode(colon === -1 ? account : account.slice(0, colon));
  const password = decode(colon === -1 ? "" : account.slice(colon + 1));
  const many = hosts.includes(",") || srv;
  const single = /^(.*?)(?::(\d+))?$/.exec(hosts)!;
  const host = many ? hosts : single[1]!.replace(/^\[(.*)\]$/, "$1");

  const tls = (): DatabaseTarget["tls"] => {
    if (srv) return "verify";
    if (/^(rediss|valkeys)$/.test(scheme)) return "on";
    const mode = options.get("sslmode") ?? options.get("ssl") ?? options.get("tls");
    if (mode !== null) {
      if (/^verify/.test(mode)) return "verify";
      return /^(disable|allow|prefer|false|0|off)$/.test(mode) ? "off" : "on";
    }
    return engine === "postgres" && !isPrivateHost(host) ? "on" : "off";
  };
  const target: DatabaseTarget = {
    engine,
    host,
    port: many ? DEFAULT_PORT[engine] : Number(single[2] ?? DEFAULT_PORT[engine]),
    database: decode(path),
    user: user || (options.get("user") ?? ""),
    tls: tls(),
    srv,
    // The other engines' options are for their client libraries.
    options:
      engine === "mongodb"
        ? new URLSearchParams(
            [...options].filter(([name]) => !/pass|secret|token/i.test(name)),
          ).toString()
        : "",
    ssh: null,
  };
  return { target, password: password || (options.get("password") ?? "") };
}
