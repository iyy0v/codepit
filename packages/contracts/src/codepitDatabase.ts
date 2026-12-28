// Codepit: the databases a workspace works with (web/desktop only).
import * as Schema from "effect/Schema";

export const DatabaseEngine = Schema.Literals(["postgres", "mongodb", "redis"]);
export type DatabaseEngine = typeof DatabaseEngine.Type;

export const DatabaseLabel = Schema.Literals(["development", "staging", "production"]);
export type DatabaseLabel = typeof DatabaseLabel.Type;

/** `on` encrypts without checking who answers; `verify` also checks the certificate. */
export const DatabaseTls = Schema.Literals(["off", "on", "verify"]);
export type DatabaseTls = typeof DatabaseTls.Type;

export const DatabaseTarget = Schema.Struct({
  engine: DatabaseEngine,
  /** Several hosts of one MongoDB cluster are separated by commas, each with its port. */
  host: Schema.String,
  port: Schema.Int,
  /** Redis: the database's number. */
  database: Schema.String,
  user: Schema.String,
  tls: DatabaseTls,
  /** The host is a DNS name that lists the cluster (`mongodb+srv`). */
  srv: Schema.Boolean,
  /** The rest of a connection URL, such as `authSource=admin`. */
  options: Schema.String,
  /** The machine to go through, as `ssh` takes it: `user@host`, or a name from its config. */
  ssh: Schema.NullOr(Schema.String),
});
export type DatabaseTarget = typeof DatabaseTarget.Type;

/** Where its address and password come from. They are read again on every connect. */
export const DatabaseSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("manual") }),
  /** `key` is a variable holding a URL, or the prefix of a group such as `DB_HOST`, `DB_PORT`. */
  Schema.Struct({ kind: Schema.Literal("env"), path: Schema.String, key: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("docker"), container: Schema.String }),
]);
export type DatabaseSource = typeof DatabaseSource.Type;

/** `ask`: agents read freely, and each write waits for the user. */
export const DatabaseAgentAccess = Schema.Literals(["off", "read", "ask"]);
export type DatabaseAgentAccess = typeof DatabaseAgentAccess.Type;

/** A write an agent wants to make. */
export const DatabaseAgentRequest = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  /** The agent's own words on why. */
  reason: Schema.String,
  risks: Schema.Array(Schema.String),
});
export type DatabaseAgentRequest = typeof DatabaseAgentRequest.Type;

export const DatabaseConnection = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Shown in workspaces in this folder or under it; null shows it everywhere. */
  folder: Schema.NullOr(Schema.String),
  label: DatabaseLabel,
  target: DatabaseTarget,
  source: DatabaseSource,
  agents: DatabaseAgentAccess,
  passwordSaved: Schema.Boolean,
  status: Schema.Literals(["off", "connecting", "on", "failed"]),
  detail: Schema.NullOr(Schema.String),
  /** Goes through the VPN of its folder. */
  viaVpn: Schema.Boolean,
  /** Until when writes are allowed, in epoch milliseconds: 0 is not at all, null is always. */
  writableUntil: Schema.NullOr(Schema.Number),
  requests: Schema.Array(DatabaseAgentRequest),
});
export type DatabaseConnection = typeof DatabaseConnection.Type;

export const DatabaseSavedQuery = Schema.Struct({
  id: Schema.String,
  connectionId: Schema.String,
  name: Schema.String,
  text: Schema.String,
});
export type DatabaseSavedQuery = typeof DatabaseSavedQuery.Type;

/** The connection a project works with on one branch. `folder` is the project's root. */
export const DatabaseBranchLink = Schema.Struct({
  folder: Schema.String,
  branch: Schema.String,
  connectionId: Schema.String,
});
export type DatabaseBranchLink = typeof DatabaseBranchLink.Type;

/** The connection a project works with on a branch that has no link of its own. */
export const DatabaseProjectDefault = Schema.Struct({
  folder: Schema.String,
  connectionId: Schema.String,
});
export type DatabaseProjectDefault = typeof DatabaseProjectDefault.Type;

export const DatabaseState = Schema.Struct({
  connections: Schema.Array(DatabaseConnection),
  queries: Schema.Array(DatabaseSavedQuery),
  links: Schema.Array(DatabaseBranchLink),
  defaults: Schema.Array(DatabaseProjectDefault),
});
export type DatabaseState = typeof DatabaseState.Type;

export const DatabaseSubscribeInput = Schema.Struct({});

export const DatabaseDiscoverInput = Schema.Struct({ folder: Schema.String });
export type DatabaseDiscoverInput = typeof DatabaseDiscoverInput.Type;

/** A database found in a project, without its password. */
export const DatabaseCandidate = Schema.Struct({
  name: Schema.String,
  /** Belongs to the folder, rather than to something else on this machine. */
  here: Schema.Boolean,
  label: DatabaseLabel,
  target: DatabaseTarget,
  source: DatabaseSource,
});
export type DatabaseCandidate = typeof DatabaseCandidate.Type;
export const DatabaseDiscoverResult = Schema.Struct({
  candidates: Schema.Array(DatabaseCandidate),
});
export type DatabaseDiscoverResult = typeof DatabaseDiscoverResult.Type;

export const DatabaseSaveInput = Schema.Struct({
  /** Null adds a connection. */
  id: Schema.NullOr(Schema.String),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  folder: Schema.NullOr(Schema.String),
  label: DatabaseLabel,
  target: DatabaseTarget,
  source: DatabaseSource,
  agents: DatabaseAgentAccess,
  /** Null leaves the saved one. */
  password: Schema.NullOr(Schema.RedactedFromValue(Schema.String)),
  /** Uses this database instead of the one its source names. */
  otherDatabase: Schema.optionalKey(Schema.String),
});
export type DatabaseSaveInput = typeof DatabaseSaveInput.Type;
export const DatabaseSaveResult = Schema.Struct({ id: Schema.String });
export type DatabaseSaveResult = typeof DatabaseSaveResult.Type;

export const DatabaseActInput = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["connect", "disconnect", "remove", "lock"]),
    id: Schema.String,
  }),
  /** Allows writes for a while; production wants its database's name. */
  Schema.Struct({ kind: Schema.Literal("unlock"), id: Schema.String, typed: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("answer"),
    id: Schema.String,
    requestId: Schema.String,
    allow: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("save-query"),
    id: Schema.String,
    queryId: Schema.NullOr(Schema.String),
    name: Schema.String,
    text: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("remove-query"),
    id: Schema.String,
    queryId: Schema.String,
  }),
  /** Works with this connection on the branch; replaces the branch's earlier link. */
  Schema.Struct({
    kind: Schema.Literal("link"),
    id: Schema.String,
    folder: Schema.String,
    branch: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("unlink"), folder: Schema.String, branch: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("set-default"), id: Schema.String, folder: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("clear-default"), folder: Schema.String }),
]);
export type DatabaseActInput = typeof DatabaseActInput.Type;
export const DatabaseActResult = Schema.Struct({});

/** A table, view or collection. */
export const DatabaseRelation = Schema.Struct({ schema: Schema.String, name: Schema.String });
export type DatabaseRelation = typeof DatabaseRelation.Type;

export const DatabaseColumn = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  nullable: Schema.Boolean,
  default: Schema.NullOr(Schema.String),
  primaryKey: Schema.Boolean,
});
export type DatabaseColumn = typeof DatabaseColumn.Type;

export const DatabaseForeignKey = Schema.Struct({
  name: Schema.String,
  from: DatabaseRelation,
  columns: Schema.Array(Schema.String),
  to: DatabaseRelation,
  toColumns: Schema.Array(Schema.String),
  /** The constraint as SQL. */
  definition: Schema.String,
});
export type DatabaseForeignKey = typeof DatabaseForeignKey.Type;

export const DatabaseIndex = Schema.Struct({
  relation: DatabaseRelation,
  name: Schema.String,
  definition: Schema.String,
  /** Belongs to a primary key or unique constraint, and goes with it. */
  constraint: Schema.Boolean,
});
export type DatabaseIndex = typeof DatabaseIndex.Type;

export const DatabaseCatalogRelation = Schema.Struct({
  ...DatabaseRelation.fields,
  kind: Schema.Literals(["table", "view", "materialized-view", "foreign-table", "collection"]),
  /** The server's estimate. */
  rows: Schema.NullOr(Schema.Number),
  columns: Schema.Array(DatabaseColumn),
});
export type DatabaseCatalogRelation = typeof DatabaseCatalogRelation.Type;

export const DatabaseCatalog = Schema.Struct({
  version: Schema.String,
  database: Schema.String,
  /** The server's other databases, with this one. */
  databases: Schema.Array(Schema.String),
  relations: Schema.Array(DatabaseCatalogRelation),
  foreignKeys: Schema.Array(DatabaseForeignKey),
  indexes: Schema.Array(DatabaseIndex),
});
export type DatabaseCatalog = typeof DatabaseCatalog.Type;

export const DatabaseFilter = Schema.Struct({
  column: Schema.String,
  operator: Schema.Literals(["=", "!=", ">", ">=", "<", "<=", "contains", "null", "not-null"]),
  value: Schema.String,
});
export type DatabaseFilter = typeof DatabaseFilter.Type;

export const DatabaseSort = Schema.Struct({
  column: Schema.String,
  descending: Schema.Boolean,
});
export type DatabaseSort = typeof DatabaseSort.Type;

/** Every value is the text the database writes for it. */
const Cell = Schema.NullOr(Schema.String);
const Row = Schema.Array(Cell);

/** What a table's rows are picked by. */
const RowQuery = {
  relation: DatabaseRelation,
  filters: Schema.Array(DatabaseFilter),
  /** A condition in SQL, on top of the filters. */
  where: Schema.String,
  sort: Schema.Array(DatabaseSort),
};

const KeyValues = Schema.Record(Schema.String, Cell);
export const DatabaseChange = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("update"),
    key: KeyValues,
    /** The new values, and the ones they replace: a row that changed meanwhile is left alone. */
    set: KeyValues,
    was: KeyValues,
  }),
  Schema.Struct({ kind: Schema.Literal("insert"), values: KeyValues }),
  Schema.Struct({ kind: Schema.Literal("delete"), key: KeyValues }),
]);
export type DatabaseChange = typeof DatabaseChange.Type;

const Page = { offset: Schema.Int, limit: Schema.Int };

export const DatabaseCall = Schema.Union([
  Schema.Struct({ op: Schema.Literal("catalog") }),
  Schema.Struct({ op: Schema.Literal("table"), relation: DatabaseRelation }),
  Schema.Struct({ op: Schema.Literal("rows"), ...RowQuery, ...Page }),
  Schema.Struct({ op: Schema.Literal("count"), ...RowQuery }),
  Schema.Struct({
    op: Schema.Literal("cell"),
    relation: DatabaseRelation,
    key: KeyValues,
    column: Schema.String,
  }),
  /** `apply: false` only answers with the statements. */
  Schema.Struct({
    op: Schema.Literal("edit"),
    relation: DatabaseRelation,
    changes: Schema.Array(DatabaseChange),
    apply: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("run"),
    /** Queries of one session share its transaction and settings. */
    session: Schema.String,
    /** Names the run, to cancel it. */
    run: Schema.String,
    text: Schema.String,
    limit: Schema.Int,
    /** `analyze` runs the statement, then undoes what it changed. */
    explain: Schema.NullOr(Schema.Literals(["plan", "analyze"])),
  }),
  /** One Redis command, already split. */
  Schema.Struct({ op: Schema.Literal("command"), args: Schema.Array(Schema.String) }),
  Schema.Struct({ op: Schema.Literal("cancel"), run: Schema.String }),
  Schema.Struct({ op: Schema.Literal("end-session"), session: Schema.String }),
  /** Reads everything, in parts: `start` names what, `next` goes on, `close` gives up. */
  Schema.Struct({
    op: Schema.Literal("export"),
    export: Schema.String,
    step: Schema.Union([
      Schema.Struct({ kind: Schema.Literal("rows"), ...RowQuery }),
      Schema.Struct({ kind: Schema.Literal("text"), text: Schema.String }),
      Schema.Struct({ kind: Schema.Literal("next") }),
      Schema.Struct({ kind: Schema.Literal("close") }),
    ]),
  }),
  /** Adds rows in parts, all or none: nothing is kept until `commit`. */
  Schema.Struct({
    op: Schema.Literal("import"),
    import: Schema.String,
    relation: DatabaseRelation,
    step: Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("rows"),
        columns: Schema.Array(Schema.String),
        rows: Schema.Array(Row),
      }),
      Schema.Struct({ kind: Schema.Literal("commit") }),
      Schema.Struct({ kind: Schema.Literal("abort") }),
    ]),
  }),
  Schema.Struct({ op: Schema.Literal("activity") }),
  Schema.Struct({
    op: Schema.Literal("stop"),
    target: Schema.String,
    /** Ends the whole connection, not only what it runs now. */
    disconnect: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("documents"),
    relation: DatabaseRelation,
    filter: Schema.String,
    sort: Schema.String,
    projection: Schema.String,
    ...Page,
  }),
  Schema.Struct({
    op: Schema.Literal("save-document"),
    relation: DatabaseRelation,
    /** Its `_id` as extended JSON; null adds the document. */
    id: Schema.NullOr(Schema.String),
    /** Null deletes it. */
    document: Schema.NullOr(Schema.String),
    /** The document as it was shown: one that changed meanwhile is left alone. */
    was: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    op: Schema.Literal("keys"),
    pattern: Schema.String,
    /** From the previous part; "0" starts over. */
    cursor: Schema.String,
  }),
  Schema.Struct({ op: Schema.Literal("key"), key: Schema.String }),
  Schema.Struct({ op: Schema.Literal("backups") }),
  Schema.Struct({ op: Schema.Literal("backup") }),
  Schema.Struct({
    op: Schema.Literals(["restore", "remove-backup"]),
    file: Schema.String,
  }),
  Schema.Struct({ op: Schema.Literal("history") }),
]);
export type DatabaseCall = typeof DatabaseCall.Type;

export const DatabaseResultColumn = Schema.Struct({ name: Schema.String, type: Schema.String });
export type DatabaseResultColumn = typeof DatabaseResultColumn.Type;

export const DatabaseRunResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("rows"),
    statement: Schema.String,
    columns: Schema.Array(DatabaseResultColumn),
    rows: Schema.Array(Row),
    /** There are more rows than were read. */
    more: Schema.Boolean,
    ms: Schema.Number,
  }),
  /** Each as extended JSON. */
  Schema.Struct({
    kind: Schema.Literal("documents"),
    statement: Schema.String,
    documents: Schema.Array(Schema.String),
    more: Schema.Boolean,
    ms: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("message"),
    statement: Schema.String,
    text: Schema.String,
    ms: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("error"),
    statement: Schema.String,
    message: Schema.String,
    hint: Schema.NullOr(Schema.String),
    /** Where in the whole text, counted from 0. */
    position: Schema.NullOr(Schema.Int),
    ms: Schema.Number,
  }),
]);
export type DatabaseRunResult = typeof DatabaseRunResult.Type;

/** A table to show as it is, such as the running queries. */
export const DatabaseReport = Schema.Struct({
  title: Schema.String,
  note: Schema.NullOr(Schema.String),
  columns: Schema.Array(Schema.String),
  rows: Schema.Array(Row),
  /** For each row, what `stop` takes; null rows can't be stopped. */
  stop: Schema.NullOr(Schema.Array(Cell)),
});
export type DatabaseReport = typeof DatabaseReport.Type;

export const DatabaseKey = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  /** Seconds left; null never expires. */
  ttl: Schema.NullOr(Schema.Number),
});
export type DatabaseKey = typeof DatabaseKey.Type;

export const DatabaseBackup = Schema.Struct({
  file: Schema.String,
  path: Schema.String,
  bytes: Schema.Number,
  createdAt: Schema.Number,
});
export type DatabaseBackup = typeof DatabaseBackup.Type;

export const DatabaseHistoryEntry = Schema.Struct({
  text: Schema.String,
  at: Schema.Number,
  ms: Schema.Number,
  failed: Schema.Boolean,
  byAgent: Schema.Boolean,
});
export type DatabaseHistoryEntry = typeof DatabaseHistoryEntry.Type;

export const DatabaseAnswer = Schema.Union([
  /** Nothing ran yet: call again with `confirm`. */
  Schema.Struct({ op: Schema.Literal("confirm"), risks: Schema.Array(Schema.String) }),
  Schema.Struct({ op: Schema.Literal("catalog"), catalog: DatabaseCatalog }),
  Schema.Struct({
    op: Schema.Literal("table"),
    /** The table as SQL that would create it. */
    definition: Schema.String,
    reports: Schema.Array(DatabaseReport),
  }),
  Schema.Struct({
    op: Schema.Literal("rows"),
    columns: Schema.Array(DatabaseResultColumn),
    rows: Schema.Array(Row),
    /** Row and column of each value that was too long to send whole. */
    clipped: Schema.Array(Schema.Array(Schema.Int)),
    more: Schema.Boolean,
  }),
  Schema.Struct({ op: Schema.Literal("count"), rows: Schema.Number, exact: Schema.Boolean }),
  Schema.Struct({ op: Schema.Literal("cell"), value: Cell }),
  Schema.Struct({ op: Schema.Literal("edit"), statements: Schema.Array(Schema.String) }),
  Schema.Struct({
    op: Schema.Literal("run"),
    results: Schema.Array(DatabaseRunResult),
    /** The session is inside a transaction. */
    transaction: Schema.Boolean,
  }),
  /** The reply as `redis-cli` shows it. */
  Schema.Struct({ op: Schema.Literal("command"), text: Schema.String }),
  Schema.Struct({ op: Schema.Literal("done") }),
  Schema.Struct({
    op: Schema.Literal("export"),
    columns: Schema.Array(DatabaseResultColumn),
    rows: Schema.Array(Row),
    done: Schema.Boolean,
  }),
  Schema.Struct({ op: Schema.Literal("activity"), reports: Schema.Array(DatabaseReport) }),
  Schema.Struct({
    op: Schema.Literal("documents"),
    documents: Schema.Array(Schema.String),
    more: Schema.Boolean,
    total: Schema.NullOr(Schema.Number),
  }),
  Schema.Struct({
    op: Schema.Literal("keys"),
    keys: Schema.Array(DatabaseKey),
    cursor: Schema.String,
    /** Keys in the whole database. */
    total: Schema.Number,
  }),
  Schema.Struct({
    op: Schema.Literal("key"),
    key: DatabaseKey,
    bytes: Schema.NullOr(Schema.Number),
    length: Schema.NullOr(Schema.Number),
    columns: Schema.Array(Schema.String),
    /** A string is one row of one column. Long collections are cut off. */
    rows: Schema.Array(Schema.Array(Schema.String)),
  }),
  Schema.Struct({ op: Schema.Literal("backups"), backups: Schema.Array(DatabaseBackup) }),
  Schema.Struct({ op: Schema.Literal("history"), entries: Schema.Array(DatabaseHistoryEntry) }),
]);
export type DatabaseAnswer = typeof DatabaseAnswer.Type;

export const DatabaseCallInput = Schema.Struct({
  id: Schema.String,
  call: DatabaseCall,
  /** Goes ahead despite the risks. On production it has to be the database's name. */
  confirm: Schema.NullOr(Schema.String),
});
export type DatabaseCallInput = typeof DatabaseCallInput.Type;

/** What the user types to go ahead on production. */
export const databaseConfirmName = ({
  name,
  target,
}: Pick<DatabaseConnection, "name" | "target">) =>
  target.engine === "redis" || target.database === "" ? name : target.database;

/** The whole answer to a write while the connection is locked. */
export const DATABASE_LOCKED = "This connection only allows reading. Allow writes first.";

/** How long writes stay allowed after unlocking. */
export const DATABASE_UNLOCK_MINUTES = 15;

const withinAny = (folders: ReadonlyArray<string>, parent: string) =>
  folders.some(
    (folder) => folder === parent || folder.startsWith(`${parent.replace(/\/+$/, "")}/`),
  );

/** The connections that belong to these folders: saved in one of them or a parent. */
export function projectDatabases<T extends { readonly folder: string | null }>(
  connections: ReadonlyArray<T>,
  folders: ReadonlyArray<string>,
): ReadonlyArray<T> {
  return connections.filter((each) => each.folder !== null && withinAny(folders, each.folder));
}

/** The connections saved for every project. */
export function globalDatabases<T extends { readonly folder: string | null }>(
  connections: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return connections.filter((each) => each.folder === null);
}

/** The connections these folders see, their own before the global ones. */
export function databasesOfFolders<T extends { readonly folder: string | null }>(
  connections: ReadonlyArray<T>,
  folders: ReadonlyArray<string>,
): ReadonlyArray<T> {
  return [...projectDatabases(connections, folders), ...globalDatabases(connections)];
}

/** Why a connection is the one to work with: linked to the branch, or the project's default. */
export type DatabaseBranchChoice<T> = {
  readonly connection: T;
  readonly reason: "branch" | "default";
};

/**
 * The connection these folders work with on `branch`: its link, else the project's default.
 * Links and defaults count only when their folder is one of `folders` or a parent of one.
 */
export function databaseForBranch<T extends { readonly id: string }>(
  state: {
    readonly links: ReadonlyArray<DatabaseBranchLink>;
    readonly defaults: ReadonlyArray<DatabaseProjectDefault>;
  },
  connections: ReadonlyArray<T>,
  folders: ReadonlyArray<string>,
  branch: string | null,
): DatabaseBranchChoice<T> | null {
  const find = (id: string) => connections.find((connection) => connection.id === id);
  if (branch !== null) {
    const link = state.links.find(
      (each) => each.branch === branch && withinAny(folders, each.folder),
    );
    const linked = link === undefined ? undefined : find(link.connectionId);
    if (linked !== undefined) return { connection: linked, reason: "branch" };
  }
  const fallback = state.defaults.find((each) => withinAny(folders, each.folder));
  const chosen = fallback === undefined ? undefined : find(fallback.connectionId);
  return chosen === undefined ? null : { connection: chosen, reason: "default" };
}
