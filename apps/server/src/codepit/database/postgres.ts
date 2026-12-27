// oxlint-disable effecttsgo/global-date -- Runs in the database worker, a plain Node process without an Effect runtime.
// Codepit: PostgreSQL, inside the worker process. Values stay the text the server writes for them,
// so nothing is lost to JavaScript's numbers and dates.
import {
  DATABASE_LOCKED,
  type DatabaseAnswer,
  type DatabaseCall,
  type DatabaseCatalog,
  type DatabaseChange,
  type DatabaseReport,
  type DatabaseResultColumn,
  type DatabaseRunResult,
} from "@codepit/contracts/codepitDatabase";
import pg from "pg";
import Cursor from "pg-cursor";

import {
  clipRows,
  DatabaseProblem,
  type Driver,
  failedRun,
  messageOf,
  type OpenRequest,
  requireWrite,
  rowSize,
  since,
  unsupported,
  withinBudget,
} from "./driver.ts";
import * as PostgresBackup from "./postgresBackup.ts";
import {
  isUnknown,
  onlyReads,
  quoteName,
  quoteText,
  risksOf,
  splitSql,
  type SqlStatement,
} from "@codepit/shared/sqlText";

type Call<Op extends DatabaseCall["op"]> = Extract<DatabaseCall, { op: Op }>;
type Row = ReadonlyArray<string | null>;

const AS_TEXT = {
  getTypeParser: () => (value: string) => value,
} as unknown as pg.CustomTypesConfig;
const EXPORT_ROWS = 2_000;
const MAX_SESSIONS = 12;
const BROWSE_TIMEOUT_MS = 30_000;

interface Session {
  readonly client: pg.Client;
  /** The server's word on its transaction: idle, in one, or in a failed one. */
  transaction: () => boolean;
  ended: boolean;
  usedAt: number;
}

const named = ({ schema, name }: { schema: string; name: string }) =>
  `${quoteName(schema)}.${quoteName(name)}`;

const CATALOG_RELATIONS = `
select n.nspname, c.relname, c.relkind, c.reltuples::bigint::text,
  coalesce(json_agg(json_build_array(a.attname, format_type(a.atttypid, a.atttypmod), not a.attnotnull,
    case when a.attgenerated <> '' then 'generated: ' || pg_get_expr(d.adbin, d.adrelid)
      when a.attidentity <> '' then 'identity' else pg_get_expr(d.adbin, d.adrelid) end,
    a.attnum = any(coalesce(p.conkey, '{}'))) order by a.attnum) filter (where a.attname is not null), '[]')::text
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
left join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
left join pg_constraint p on p.conrelid = c.oid and p.contype = 'p'
where c.relkind in ('r','p','v','m','f') and not c.relispartition
  and n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_(toast|temp)'
  and has_schema_privilege(n.oid, 'usage')
group by n.nspname, c.relname, c.relkind, c.reltuples
order by n.nspname, c.relname
limit 5000`;

const CATALOG_KEYS = `
select k.conname, n.nspname, c.relname, fn.nspname, fc.relname, pg_get_constraintdef(k.oid),
  (select json_agg(a.attname order by x.at) from unnest(k.conkey) with ordinality x(num, at)
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.num)::text,
  (select json_agg(a.attname order by x.at) from unnest(k.confkey) with ordinality x(num, at)
    join pg_attribute a on a.attrelid = k.confrelid and a.attnum = x.num)::text
from pg_constraint k
join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
join pg_class fc on fc.oid = k.confrelid join pg_namespace fn on fn.oid = fc.relnamespace
where k.contype = 'f' and k.conparentid = 0
order by 2, 3, 1 limit 10000`;

const CATALOG_INDEXES = `
select n.nspname, c.relname, i.relname, pg_get_indexdef(x.indexrelid),
  exists(select 1 from pg_constraint k where k.conindid = x.indexrelid and k.contype in ('p','u','x'))::text
from pg_index x
join pg_class c on c.oid = x.indrelid join pg_class i on i.oid = x.indexrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_(toast|temp)'
  and not c.relispartition
order by 1, 2, 3 limit 10000`;

const KIND = {
  r: "table",
  p: "table",
  v: "view",
  m: "materialized-view",
  f: "foreign-table",
} as const;

const OPERATORS = { "=": "=", "!=": "<>", ">": ">", ">=": ">=", "<": "<", "<=": "<=" } as const;

export async function openPostgres(
  { target, password, container }: OpenRequest,
  address: { readonly host: string; readonly port: number },
): Promise<Driver> {
  const settings: pg.ClientConfig = {
    host: address.host,
    port: address.port,
    database: target.database || target.user || "postgres",
    user: target.user || "postgres",
    password,
    application_name: "Codepit",
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    ssl:
      target.tls === "off"
        ? false
        : {
            rejectUnauthorized: target.tls === "verify",
            ...(/^[\d.:]+$/.test(target.host) ? {} : { servername: target.host }),
          },
  };

  const openSession = async (): Promise<Session> => {
    const client = new pg.Client(settings);
    let status = "I";
    // Not in pg's types: the status that ends every answer of the server.
    const wire = (client as unknown as { connection: NodeJS.EventEmitter }).connection;
    wire.on("readyForQuery", (message: { readonly status: string }) => {
      status = message.status;
    });
    const session: Session = {
      client,
      transaction: () => status !== "I",
      ended: false,
      usedAt: Date.now(),
    };
    client.on("error", () => {
      session.ended = true;
    });
    client.on("end", () => {
      session.ended = true;
    });
    await client.connect();
    return session;
  };
  const select = async (client: pg.Client, text: string, values: ReadonlyArray<unknown> = []) => {
    const result = await client.query<Array<string | null>>({
      text,
      values: [...values],
      rowMode: "array",
      types: AS_TEXT,
      // Takes a single statement, so a condition the user writes can't end the transaction.
      queryMode: "extended",
    } as pg.QueryArrayConfig);
    const columns = await typeNames(client, result.fields);
    return { columns, rows: result.rows, result };
  };

  const types = new Map<number, string>();
  const typeNames = async (
    client: pg.Client,
    fields: ReadonlyArray<pg.FieldDef>,
  ): Promise<DatabaseResultColumn[]> => {
    const unknown = [...new Set(fields.map((field) => field.dataTypeID))].filter(
      (id) => !types.has(id),
    );
    if (unknown.length > 0) {
      // A failed transaction answers nothing more, and a type's name isn't worth an error.
      const found = await client
        .query<{ oid: number; name: string }>(
          "select oid::int, format_type(oid, null) as name from pg_type where oid = any($1::oid[])",
          [unknown],
        )
        .catch(() => ({ rows: [] }));
      for (const { oid, name } of found.rows) types.set(oid, name);
    }
    return fields.map((field) => ({
      name: field.name,
      type: types.get(field.dataTypeID) ?? "",
    }));
  };

  /** Shared by everything but the query tabs; its calls wait for each other. */
  let browse = await openSession();
  let queue: Promise<unknown> = Promise.resolve();
  const onBrowse = <A>(use: (client: pg.Client) => Promise<A>): Promise<A> => {
    const next = queue.then(async () => {
      if (browse.ended) browse = await openSession();
      return use(browse.client);
    });
    queue = next.catch(() => undefined);
    return next;
  };
  const inTransaction = async <A>(
    client: pg.Client,
    mode: "read only" | "read write",
    use: () => Promise<A>,
  ): Promise<A> => {
    await client.query(`begin transaction ${mode}`);
    try {
      // Once it has read something, a transaction can't be switched to writing.
      await client.query(`set local statement_timeout = ${BROWSE_TIMEOUT_MS}; select 1`);
      const value = await use();
      await client.query("commit");
      return value;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  };
  const reading = <A>(use: (client: pg.Client) => Promise<A>) =>
    onBrowse((client) => inTransaction(client, "read only", () => use(client)));

  const catalog = async (): Promise<DatabaseCatalog> =>
    reading(async (client) => {
      const about = await select(
        client,
        `select current_setting('server_version'), current_database(),
          (select json_agg(datname order by datname)::text from pg_database
            where datallowconn and not datistemplate and has_database_privilege(oid, 'connect'))`,
      );
      const [version, database, databases] = about.rows[0]!;
      const relations = await select(client, CATALOG_RELATIONS);
      const keys = await select(client, CATALOG_KEYS);
      const indexes = await select(client, CATALOG_INDEXES);
      return {
        version: `PostgreSQL ${version}`,
        database: database!,
        databases: JSON.parse(databases ?? "[]") as string[],
        relations: relations.rows.map(([schema, name, kind, rows, columns]) => ({
          schema: schema!,
          name: name!,
          kind: KIND[kind as keyof typeof KIND],
          // Never analyzed, or a view.
          rows: Number(rows) < 0 || kind === "v" ? null : Number(rows),
          columns: (
            JSON.parse(columns!) as Array<[string, string, boolean, string | null, boolean]>
          ).map(([column, type, nullable, byDefault, primaryKey]) => ({
            name: column,
            type,
            nullable,
            default: byDefault,
            primaryKey,
          })),
        })),
        foreignKeys: keys.rows.map(
          ([name, schema, table, toSchema, toTable, definition, columns, toColumns]) => ({
            name: name!,
            from: { schema: schema!, name: table! },
            columns: JSON.parse(columns ?? "[]") as string[],
            to: { schema: toSchema!, name: toTable! },
            toColumns: JSON.parse(toColumns ?? "[]") as string[],
            definition: definition!,
          }),
        ),
        indexes: indexes.rows.map(([schema, table, name, definition, constraint]) => ({
          relation: { schema: schema!, name: table! },
          name: name!,
          definition: definition!,
          constraint: constraint === "true",
        })),
      };
    });

  /** The `where`, and its values as parameters. */
  const conditions = (query: Pick<Call<"rows">, "filters" | "where">) => {
    const values: string[] = [];
    const parts = query.filters.map(({ column, operator, value }) => {
      const name = quoteName(column);
      if (operator === "null") return `${name} is null`;
      if (operator === "not-null") return `${name} is not null`;
      values.push(value);
      if (operator !== "contains") return `${name} ${OPERATORS[operator]} $${values.length}`;
      return `strpos(lower(${name}::text), lower($${values.length}::text)) > 0`;
    });
    // On lines of its own, so that a comment in it can't hide what follows.
    if (query.where.trim() !== "") parts.push(`(\n${query.where}\n)`);
    return { sql: parts.length === 0 ? "" : ` where ${parts.join(" and ")}`, values };
  };

  const keyOf = async (client: pg.Client, relation: Call<"rows">["relation"]) => {
    const { rows } = await select(
      client,
      `select (select json_agg(a.attname order by a.attnum) from pg_attribute a
          where a.attrelid = x.indrelid and a.attnum = any(x.indkey::int2[]))::text
        from pg_index x where x.indrelid = to_regclass($1) and x.indisprimary`,
      [named(relation)],
    );
    return JSON.parse(rows[0]?.[0] ?? "[]") as string[];
  };

  const rowsSql = async (
    client: pg.Client,
    query: Omit<Call<"rows">, "op" | "offset" | "limit">,
  ) => {
    const { sql, values } = conditions(query);
    const sorted = new Set(query.sort.map(({ column }) => column));
    // The key last makes the order the same on every page.
    const order = [
      ...query.sort.map(
        ({ column, descending }) =>
          `${quoteName(column)} ${descending ? "desc nulls last" : "asc nulls first"}`,
      ),
      ...(await keyOf(client, query.relation)).filter((name) => !sorted.has(name)).map(quoteName),
    ];
    return {
      text: `select * from ${named(query.relation)}${sql}${
        order.length === 0 ? "" : ` order by ${order.join(", ")}`
      }`,
      values,
    };
  };

  const rows = async (call: Call<"rows">): Promise<DatabaseAnswer> =>
    reading(async (client) => {
      const { text, values } = await rowsSql(client, call);
      const found = await select(
        client,
        `${text} limit ${call.limit + 1} offset ${call.offset}`,
        values,
      );
      const page = clipRows(found.rows.slice(0, call.limit));
      return {
        op: "rows",
        columns: found.columns,
        rows: page.rows,
        clipped: page.clipped,
        more: found.rows.length > call.limit,
      };
    });

  const count = async (call: Call<"count">): Promise<DatabaseAnswer> =>
    onBrowse(async (client) => {
      const { sql, values } = conditions(call);
      const from = `from ${named(call.relation)}${sql}`;
      try {
        return await inTransaction(client, "read only", async () => {
          await client.query("set local statement_timeout = 3000");
          const { rows: counted } = await select(client, `select count(*) ${from}`, values);
          return { op: "count", rows: Number(counted[0]![0]), exact: true };
        });
      } catch (error) {
        // 57014: it took too long, so the planner's guess has to do.
        if (!(error instanceof pg.DatabaseError) || error.code !== "57014") throw error;
        return inTransaction(client, "read only", async () => {
          const { rows: plan } = await select(
            client,
            `explain (format json) select 1 ${from}`,
            values,
          );
          const [root] = JSON.parse(plan[0]![0]!) as [{ Plan: { "Plan Rows": number } }];
          return { op: "count", rows: root.Plan["Plan Rows"], exact: false };
        });
      }
    });

  /** `"id" = $1 and …`, and the values. */
  const keyMatch = (key: Readonly<Record<string, string | null>>, first: number) => {
    const names = Object.keys(key);
    if (names.length === 0) throw new DatabaseProblem("This row has no key to find it by.");
    return {
      sql: names.map((name, at) => `${quoteName(name)} = $${first + at}`).join(" and "),
      values: names.map((name) => key[name]!),
    };
  };

  const cell = async (call: Call<"cell">): Promise<DatabaseAnswer> =>
    reading(async (client) => {
      const match = keyMatch(call.key, 1);
      const found = await select(
        client,
        `select ${quoteName(call.column)} from ${named(call.relation)} where ${match.sql}`,
        match.values,
      );
      if (found.rows.length !== 1) throw new DatabaseProblem("This row isn't there anymore.");
      return { op: "cell", value: found.rows[0]![0]! };
    });

  const changeSql = (relation: Call<"edit">["relation"], change: DatabaseChange) => {
    const table = named(relation);
    if (change.kind === "insert") {
      const names = Object.keys(change.values);
      return names.length === 0
        ? { text: `insert into ${table} default values`, values: [] }
        : {
            text: `insert into ${table} (${names.map(quoteName).join(", ")}) values (${names
              .map((_, at) => `$${at + 1}`)
              .join(", ")})`,
            values: names.map((name) => change.values[name]!),
          };
    }
    if (change.kind === "delete") {
      const match = keyMatch(change.key, 1);
      return { text: `delete from ${table} where ${match.sql}`, values: match.values };
    }
    const names = Object.keys(change.set);
    const match = keyMatch(change.key, names.length + 1);
    const was = Object.keys(change.was);
    const first = names.length + match.values.length + 1;
    return {
      text: `update ${table} set ${names
        .map((name, at) => `${quoteName(name)} = $${at + 1}`)
        .join(", ")} where ${match.sql}${was
        .map((name, at) => ` and ${quoteName(name)}::text is not distinct from $${first + at}`)
        .join("")}`,
      values: [
        ...names.map((name) => change.set[name]!),
        ...match.values,
        ...was.map((name) => change.was[name]!),
      ],
    };
  };

  const edit = async (
    call: Call<"edit">,
    context: Parameters<Driver["call"]>[1],
  ): Promise<DatabaseAnswer> => {
    const changes = call.changes.map((change) => changeSql(call.relation, change));
    const statements = call.changes.map((change) => {
      // Shown without the check for changes made meanwhile, which only matters while it runs.
      const { text, values } = changeSql(
        call.relation,
        change.kind === "update" ? { ...change, was: {} } : change,
      );
      return `${text.replace(/\$(\d+)/g, (_, number: string) => quoteText(values[Number(number) - 1]!))};`;
    });
    if (!call.apply) return { op: "edit", statements };
    requireWrite(context);
    await onBrowse((client) =>
      inTransaction(client, "read write", async () => {
        for (const [at, { text, values }] of changes.entries()) {
          const done = await client.query(text, values);
          if (done.rowCount !== 1) {
            throw new DatabaseProblem(
              `Nothing was saved: a row was changed or removed by someone else meanwhile.\n${statements[at]!}`,
            );
          }
        }
      }),
    );
    return { op: "edit", statements };
  };

  const sessions = new Map<string, Session>();
  const sessionFor = async (id: string) => {
    const known = sessions.get(id);
    if (known !== undefined && !known.ended) {
      known.usedAt = Date.now();
      return known;
    }
    const idle = [...sessions]
      .filter(([, session]) => session.ended || !session.transaction())
      .sort(([, a], [, b]) => a.usedAt - b.usedAt);
    if (sessions.size >= MAX_SESSIONS && idle[0] !== undefined) await endSession(idle[0][0]);
    const session = await openSession();
    sessions.set(id, session);
    return session;
  };
  const endSession = async (id: string) => {
    const session = sessions.get(id);
    sessions.delete(id);
    if (session !== undefined && !session.ended) await session.client.end().catch(() => undefined);
  };

  /** The sessions that work on a run, to cancel it. */
  const running = new Map<string, pg.Client>();
  const cancelled = new Set<string>();
  const cancel = async (run: string) => {
    const client = running.get(run);
    if (client === undefined) return;
    cancelled.add(run);
    const other = new pg.Client(settings);
    await other.connect();
    const { processID } = client as unknown as { processID: number };
    await other
      .query("select pg_cancel_backend($1)", [processID])
      .finally(() => other.end().catch(() => undefined));
  };

  const readRows = async (client: pg.Client, text: string, values: Row, limit: number) => {
    const cursor = client.query(
      new Cursor<Array<string | null>>(text, [...values], { rowMode: "array", types: AS_TEXT }),
    );
    try {
      const found = await cursor.read(limit + 1);
      const { _result: result } = cursor as unknown as { _result: pg.QueryResult };
      return { rows: found, fields: result.fields ?? [], command: result.command };
    } finally {
      await cursor.close();
    }
  };

  const runStatement = async (
    client: pg.Client,
    statement: SqlStatement,
    limit: number,
  ): Promise<DatabaseRunResult> => {
    const start = performance.now();
    const notices: string[] = [];
    const onNotice = (notice: { readonly message?: string | undefined }) => {
      if (notices.length < 50) notices.push(notice.message ?? "");
    };
    client.on("notice", onNotice);
    try {
      let found: { rows: Array<Array<string | null>>; fields: ReadonlyArray<pg.FieldDef> };
      let summary = "";
      if (onlyReads(statement)) {
        found = await readRows(client, statement.text, [], limit);
      } else {
        const result = await client.query<Array<string | null>>({
          text: statement.text,
          rowMode: "array",
          types: AS_TEXT,
          // Makes pg use the protocol that takes a single statement.
          queryMode: "extended",
        } as pg.QueryArrayConfig);
        found = { rows: result.rows, fields: result.fields };
        summary = `${result.command ?? "Done"}${
          result.rowCount === null ? "" : ` · ${result.rowCount} rows`
        }`;
      }
      const ms = since(start);
      if (found.fields.length === 0) {
        return {
          kind: "message",
          statement: statement.text,
          text: [summary || "Done", ...notices].join("\n"),
          ms,
        };
      }
      const kept = withinBudget(found.rows.slice(0, limit), rowSize);
      return {
        kind: "rows",
        statement: statement.text,
        columns: await typeNames(client, found.fields),
        rows: kept,
        more: found.rows.length > kept.length,
        ms,
      };
    } catch (error) {
      const at =
        error instanceof pg.DatabaseError && error.position !== undefined
          ? // The server counts characters, JavaScript counts UTF-16 units.
            statement.start +
            [...statement.text].slice(0, Number(error.position) - 1).join("").length
          : null;
      const hint =
        error instanceof pg.DatabaseError
          ? [error.detail, error.hint, ...notices].filter(Boolean).join("\n") || null
          : null;
      return failedRun(statement.text, start, error, at, hint);
    } finally {
      client.off("notice", onNotice);
    }
  };

  const run = async (
    call: Call<"run">,
    context: Parameters<Driver["call"]>[1],
  ): Promise<DatabaseAnswer> => {
    const statements = splitSql(call.text);
    if (call.explain !== null && statements.length !== 1) {
      throw new DatabaseProblem("Pick one statement to explain.");
    }
    const [first] = statements;
    const session = await sessionFor(call.session);
    const { client } = session;
    const answer = (results: DatabaseRunResult[]): DatabaseAnswer => ({
      op: "run",
      results,
      transaction: session.transaction(),
    });

    if (call.explain !== null) {
      const analyze = call.explain === "analyze";
      if (analyze && !onlyReads(first!)) requireWrite(context);
      if (session.transaction()) throw new DatabaseProblem("End the open transaction first.");
      await client.query(`begin transaction ${context.write ? "read write" : "read only"}`);
      try {
        await client.query("select 1");
        const text = `explain (format json${analyze ? ", analyze, buffers" : ""}) ${first!.text}`;
        running.set(call.run, client);
        const result = await runStatement(client, { ...first!, text, words: ["EXPLAIN"] }, 10);
        return {
          op: "run",
          results: [result.kind === "error" ? { ...result, position: null } : result],
          transaction: false,
        };
      } finally {
        running.delete(call.run);
        await client.query("rollback");
      }
    }

    if (!context.write) {
      const ends = (words: ReadonlyArray<string>) => words[0] === "ROLLBACK";
      if (session.transaction() && !statements.every(({ words }) => ends(words))) {
        throw new DatabaseProblem(
          "Writes were locked again while a transaction was open. Run ROLLBACK, or allow writes to go on with it.",
        );
      }
      if (!statements.every((each) => onlyReads(each) || isUnknown(each) || ends(each.words))) {
        throw new DatabaseProblem(DATABASE_LOCKED);
      }
    } else if (!context.confirmed) {
      const risks = [...new Set(statements.flatMap(risksOf))];
      if (risks.length > 0) return { op: "confirm", risks };
    }

    const results: DatabaseRunResult[] = [];
    running.set(call.run, client);
    try {
      for (const statement of statements) {
        if (cancelled.has(call.run)) break;
        const reads = !context.write && !session.transaction();
        if (reads) {
          await client.query("begin transaction read only");
          await client.query("select 1");
        }
        const result = await runStatement(client, statement, call.limit);
        if (reads) await client.query("rollback").catch(() => undefined);
        results.push(result);
        if (result.kind === "error") break;
      }
    } finally {
      running.delete(call.run);
      cancelled.delete(call.run);
    }
    return answer(results);
  };

  interface Export {
    readonly client: pg.Client;
    readonly cursor: Cursor<Array<string | null>>;
    columns: ReadonlyArray<DatabaseResultColumn>;
  }
  const exports = new Map<string, Export>();
  const endExport = async (id: string) => {
    const open = exports.get(id);
    exports.delete(id);
    if (open !== undefined) await open.client.end().catch(() => undefined);
  };
  const exportRows = async (call: Call<"export">): Promise<DatabaseAnswer> => {
    const { step } = call;
    if (step.kind === "close") {
      await endExport(call.export);
      return { op: "done" };
    }
    if (step.kind !== "next") {
      const { client } = await openSession();
      try {
        await client.query("begin transaction isolation level repeatable read read only");
        await client.query("select 1");
        let query: { readonly text: string; readonly values: ReadonlyArray<string> };
        if (step.kind === "rows") query = await rowsSql(client, step);
        else {
          const [only, ...others] = splitSql(step.text);
          if (only === undefined || others.length > 0 || !onlyReads(only)) {
            throw new DatabaseProblem("Only a single query that reads can be exported.");
          }
          query = { text: only.text, values: [] };
        }
        const cursor = client.query(
          new Cursor<Array<string | null>>(query.text, [...query.values], {
            rowMode: "array",
            types: AS_TEXT,
          }),
        );
        exports.set(call.export, { client, cursor, columns: [] });
      } catch (error) {
        await client.end().catch(() => undefined);
        throw error;
      }
    }
    const open = exports.get(call.export);
    if (open === undefined) throw new DatabaseProblem("This export has ended.");
    try {
      const part = await open.cursor.read(EXPORT_ROWS);
      if (open.columns.length === 0) {
        const { _result: result } = open.cursor as unknown as { _result: pg.QueryResult };
        // The cursor keeps its own session busy.
        open.columns = await onBrowse((client) => typeNames(client, result.fields ?? []));
      }
      const done = part.length < EXPORT_ROWS;
      if (done) await endExport(call.export);
      return { op: "export", columns: open.columns, rows: part, done };
    } catch (error) {
      await endExport(call.export);
      throw error;
    }
  };

  const imports = new Map<string, pg.Client>();
  const importRows = async (
    call: Call<"import">,
    context: Parameters<Driver["call"]>[1],
  ): Promise<DatabaseAnswer> => {
    const { step } = call;
    let client = imports.get(call.import);
    const end = async (last: "commit" | "rollback") => {
      imports.delete(call.import);
      await client?.query(last).finally(() => client?.end().catch(() => undefined));
    };
    if (step.kind === "abort") {
      await end("rollback").catch(() => undefined);
      return { op: "done" };
    }
    requireWrite(context);
    if (step.kind === "commit") {
      await end("commit");
      return { op: "done" };
    }
    if (client === undefined) {
      client = (await openSession()).client;
      await client.query("begin");
      imports.set(call.import, client);
    }
    const names = step.columns.map(quoteName).join(", ");
    // The protocol allows 65535 parameters in one statement.
    const size = Math.max(1, Math.floor(60_000 / step.columns.length));
    try {
      for (let at = 0; at < step.rows.length; at += size) {
        const part = step.rows.slice(at, at + size);
        const marks = part.map(
          (_, row) =>
            `(${step.columns.map((_name, column) => `$${row * step.columns.length + column + 1}`).join(",")})`,
        );
        await client.query(
          `insert into ${named(call.relation)} (${names}) values ${marks.join(",")}`,
          part.flat(),
        );
      }
    } catch (error) {
      await end("rollback").catch(() => undefined);
      throw new DatabaseProblem(`Nothing was imported. ${messageOf(error)}`, { cause: error });
    }
    return { op: "done" };
  };

  const report = async (
    client: pg.Client,
    title: string,
    text: string,
    values: ReadonlyArray<string> = [],
    note: string | null = null,
  ): Promise<DatabaseReport> => {
    const found = await select(client, text, values);
    return {
      title,
      note,
      columns: found.columns.map(({ name }) => name),
      rows: found.rows,
      stop: null,
    };
  };

  const table = async (call: Call<"table">): Promise<DatabaseAnswer> =>
    reading(async (client) => {
      const { relation } = call;
      const id = [named(relation)];
      const about = await select(
        client,
        `select c.relkind, case when c.relkind in ('v','m') then pg_get_viewdef(c.oid, true) end,
          (select json_agg(quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod)
              || case when a.attidentity = 'a' then ' generated always as identity'
                when a.attidentity = 'd' then ' generated by default as identity'
                when a.attgenerated = 's' then ' generated always as (' || pg_get_expr(d.adbin, d.adrelid) || ') stored'
                when d.adbin is not null then ' default ' || pg_get_expr(d.adbin, d.adrelid) else '' end
              || case when a.attnotnull then ' not null' else '' end order by a.attnum)
            from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
            where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)::text,
          (select json_agg('constraint ' || quote_ident(k.conname) || ' ' || pg_get_constraintdef(k.oid, true)
              order by k.contype desc, k.conname)
            from pg_constraint k where k.conrelid = c.oid and k.contype in ('p','u','f','c','x'))::text,
          (select json_agg(pg_get_indexdef(x.indexrelid) order by x.indexrelid) from pg_index x
            where x.indrelid = c.oid and not exists
              (select 1 from pg_constraint k where k.conindid = x.indexrelid and k.conrelid = c.oid))::text
        from pg_class c where c.oid = to_regclass($1)`,
        id,
      );
      const found = about.rows[0];
      if (found === undefined) throw new DatabaseProblem("This table isn't there anymore.");
      const [kind, view, columns, constraints, indexes] = found;
      const lines = [columns, constraints].flatMap((part) => JSON.parse(part ?? "[]") as string[]);
      const definition = [
        view === null
          ? `create table ${named(relation)} (\n  ${lines.join(",\n  ")}\n);`
          : `create ${kind === "m" ? "materialized view" : "view"} ${named(relation)} as\n${view!.trim()}`,
        ...(JSON.parse(indexes ?? "[]") as string[]).map((index) => `${index};`),
      ].join("\n");
      const reports = [
        await report(
          client,
          "Columns",
          `select a.attname as "Name", format_type(a.atttypid, a.atttypmod) as "Type",
            case when a.attnotnull then 'no' else 'yes' end as "Null",
            case when a.attidentity <> '' then 'identity' else pg_get_expr(d.adbin, d.adrelid) end as "Default",
            col_description(a.attrelid, a.attnum) as "Comment"
          from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
          where a.attrelid = to_regclass($1) and a.attnum > 0 and not a.attisdropped order by a.attnum`,
          id,
        ),
        await report(
          client,
          "Indexes",
          `select i.relname as "Name", pg_get_indexdef(x.indexrelid) as "Definition",
            pg_size_pretty(pg_relation_size(x.indexrelid)) as "Size", s.idx_scan as "Times used"
          from pg_index x join pg_class i on i.oid = x.indexrelid
          left join pg_stat_all_indexes s on s.indexrelid = x.indexrelid
          where x.indrelid = to_regclass($1) order by i.relname`,
          id,
        ),
        await report(
          client,
          "Constraints",
          `select conname as "Name", pg_get_constraintdef(oid, true) as "Definition"
          from pg_constraint where conrelid = to_regclass($1) order by contype desc, conname`,
          id,
        ),
        await report(
          client,
          "Referenced by",
          `select conrelid::regclass::text as "Table", conname as "Name", pg_get_constraintdef(oid, true) as "Definition"
          from pg_constraint where confrelid = to_regclass($1) and contype = 'f' order by 1, 2`,
          id,
        ),
        await report(
          client,
          "Triggers",
          `select tgname as "Name", pg_get_triggerdef(oid, true) as "Definition"
          from pg_trigger where tgrelid = to_regclass($1) and not tgisinternal order by 1`,
          id,
        ),
        await report(
          client,
          "Size",
          `select pg_size_pretty(pg_total_relation_size(c.oid)) as "Total",
            pg_size_pretty(pg_table_size(c.oid)) as "Rows", pg_size_pretty(pg_indexes_size(c.oid)) as "Indexes",
            s.n_live_tup as "Live rows", s.n_dead_tup as "Dead rows",
            coalesce(s.last_autovacuum, s.last_vacuum)::timestamptz(0) as "Last vacuum",
            coalesce(s.last_autoanalyze, s.last_analyze)::timestamptz(0) as "Last analyze"
          from pg_class c left join pg_stat_all_tables s on s.relid = c.oid where c.oid = to_regclass($1)`,
          id,
        ),
      ].filter(({ rows: any }) => any.length > 0);
      return { op: "table", definition, reports };
    });

  const activity = async (): Promise<DatabaseAnswer> =>
    reading(async (client) => {
      const queries = await report(
        client,
        "Connections",
        `select pid as "Process", usename as "User", application_name as "Program", state as "State",
          date_trunc('milliseconds', now() - coalesce(case when state = 'active' then query_start end, state_change)) as "For",
          coalesce(wait_event_type || ': ' || wait_event, '') as "Waits for",
          array_to_string(pg_blocking_pids(pid), ', ') as "Blocked by", left(query, 2000) as "Query"
        from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'
        order by (state = 'active') desc, query_start limit 200`,
      );
      const { rows: extension } = await select(
        client,
        "select extnamespace::regnamespace::text from pg_extension where extname = 'pg_stat_statements'",
      );
      const slow = async (): Promise<DatabaseReport> => {
        const title = "Slowest queries";
        const none = { title, columns: [], rows: [], stop: null };
        const namespace = extension[0]?.[0];
        if (!namespace) {
          return {
            ...none,
            note: "Needs the pg_stat_statements extension, which this database doesn't have.",
          };
        }
        await client.query("savepoint slow");
        try {
          return await report(
            client,
            title,
            `select calls as "Runs", round(mean_exec_time::numeric, 2) as "Average ms",
              round(total_exec_time::numeric) as "Total ms", rows as "Rows", left(query, 2000) as "Query"
            from ${namespace}.pg_stat_statements
            where dbid = (select oid from pg_database where datname = current_database())
            order by mean_exec_time desc limit 30`,
          );
        } catch (error) {
          await client.query("rollback to savepoint slow");
          return { ...none, note: messageOf(error) };
        }
      };
      const reports = [
        { ...queries, stop: queries.rows.map((row) => row[0] ?? null) },
        await slow(),
        await report(
          client,
          "Largest tables",
          `select c.oid::regclass::text as "Table", pg_size_pretty(pg_total_relation_size(c.oid)) as "Size",
            pg_size_pretty(pg_indexes_size(c.oid)) as "Indexes", c.reltuples::bigint as "Rows",
            s.seq_scan as "Full scans", s.idx_scan as "Index scans"
          from pg_class c join pg_stat_user_tables s on s.relid = c.oid
          order by pg_total_relation_size(c.oid) desc limit 30`,
        ),
        await report(
          client,
          "Unused indexes",
          `select s.indexrelid::regclass::text as "Index", s.relid::regclass::text as "Table",
            pg_size_pretty(pg_relation_size(s.indexrelid)) as "Size"
          from pg_stat_user_indexes s join pg_index x on x.indexrelid = s.indexrelid
          where s.idx_scan = 0 and not x.indisunique
          order by pg_relation_size(s.indexrelid) desc limit 30`,
          [],
          "Never used since the server started counting. A replica may still use them.",
        ),
      ];
      return { op: "activity", reports };
    });

  const stop = async (call: Call<"stop">, context: Parameters<Driver["call"]>[1]) => {
    requireWrite(context);
    const { rows: done } = await onBrowse((client) =>
      select(client, `select pg_${call.disconnect ? "terminate" : "cancel"}_backend($1::int)`, [
        call.target,
      ]),
    );
    if (done[0]?.[0] !== "t") throw new DatabaseProblem("That connection has already ended.");
    return { op: "done" } as const;
  };

  const tools = { settings, container, target };
  return {
    call: async (call, context) => {
      switch (call.op) {
        case "catalog":
          return { op: "catalog", catalog: await catalog() };
        case "table":
          return table(call);
        case "rows":
          return rows(call);
        case "count":
          return count(call);
        case "cell":
          return cell(call);
        case "edit":
          return edit(call, context);
        case "run":
          return run(call, context);
        case "cancel":
          await cancel(call.run);
          return { op: "done" };
        case "end-session":
          await endSession(call.session);
          return { op: "done" };
        case "export":
          return exportRows(call);
        case "import":
          return importRows(call, context);
        case "activity":
          return activity();
        case "stop":
          return stop(call, context);
        default:
          return unsupported(call);
      }
    },
    backupExtension: ".dump",
    backup: (file) => PostgresBackup.backup(tools, file),
    restore: (file) => PostgresBackup.restore(tools, file),
    close: async () => {
      const clients = [
        browse.client,
        ...[...sessions.values()].map(({ client }) => client),
        ...[...exports.values()].map(({ client }) => client),
        ...imports.values(),
      ];
      await Promise.all(clients.map((client) => client.end().catch(() => undefined)));
    },
  };
}
