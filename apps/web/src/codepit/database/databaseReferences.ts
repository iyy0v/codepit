import type { DatabaseContextRecord } from "@codepit/contracts/composerContext";
import type {
  DatabaseCatalog,
  DatabaseConnection,
  DatabaseReport,
  DatabaseRunResult,
} from "@codepit/contracts/codepitDatabase";
import { databaseContextRecord } from "@codepit/shared/composerContextReferences";
import { catalogText, fitLines, relationText } from "@codepit/shared/databaseText";

import { ENGINES, LABELS } from "./databaseNames";
import type { GridColumn, GridRow } from "./DataGrid";

/** Something in a database, as an agent gets it. */
export interface Picked {
  /** On the chip. */
  readonly label: string;
  readonly what: string;
  readonly text: string;
}

const LIMIT = 40_000;
const short = (text: string, length = 40) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
};
const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;
/** Keeps null apart from the text "null". */
const written = (value: string | null) => (value === null ? "null" : JSON.stringify(value));

export function databaseReference(
  { id, label, name, target }: DatabaseConnection,
  picked: Picked,
): DatabaseContextRecord {
  const place = target.database === "" || target.database === name ? "" : `, ${target.database}`;
  return databaseContextRecord({
    ...picked,
    connectionId: id,
    database: `${name}${place} (${ENGINES[target.engine]}, ${LABELS[label].text.toLowerCase()})`,
  });
}

export interface GridPick {
  /** The table, or null for a query's result. */
  readonly table: string | null;
  readonly columns: ReadonlyArray<GridColumn>;
  readonly rows: ReadonlyArray<GridRow>;
  /** The query that answered with these rows. */
  readonly query: string | null;
}
/** Rows and columns, both ends included. */
export interface GridBox {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

const from = ({ query }: GridPick) => (query === null ? [] : ["query:", query.trim(), ""]);
const place = ({ table }: GridPick) => table ?? "query result";

/** `id=5`, for the row's own key. */
const keyOf = ({ columns }: GridPick, row: GridRow) =>
  columns
    .flatMap(({ name, primaryKey }, at) => (primaryKey ? [`${name}=${row[at] ?? "null"}`] : []))
    .join(", ");

export function pickValue(grid: GridPick, row: number, column: number): Picked {
  const { name, type } = grid.columns[column]!;
  const cells = grid.rows[row]!;
  const value = cells[column] ?? null;
  const key = keyOf(grid, cells);
  return {
    label: `${grid.table === null ? "" : `${grid.table}.`}${name} = ${short(value ?? "null", 24)}`,
    what: `value of ${name} in ${place(grid)}`,
    text: [
      ...from(grid),
      `column: ${name} (${type})`,
      ...(key === "" ? [] : [`row: ${key}`]),
      `value: ${value === null ? "null" : /\n/.test(value) ? `\n${value}` : value}`,
    ].join("\n"),
  };
}

/** Whole rows, or some columns of them; the key always comes along. */
export function pickRows(grid: GridPick, box: GridBox): Picked {
  const rows = grid.rows.slice(box.top, box.bottom + 1);
  const picked = grid.columns.flatMap((column, at) =>
    (at >= box.left && at <= box.right) || column.primaryKey ? [at] : [],
  );
  const whole = picked.length === grid.columns.length;
  const key = rows.length === 1 ? keyOf(grid, rows[0]!) : "";
  const label =
    rows.length === 1
      ? `${place(grid)} ${key === "" ? `row ${box.top + 1}` : key}`
      : `${place(grid)}: ${count(rows.length, "row")}`;
  const names = picked.map((at) => grid.columns[at]!);
  return {
    label,
    what: `${count(rows.length, "row")} of ${place(grid)}${whole ? "" : `, only ${names.map(({ name }) => name).join(", ")}`}`,
    text: [
      ...from(grid),
      rows.length === 1
        ? names
            .map(
              ({ name, type }, at) =>
                `${name} (${type}): ${written(rows[0]![picked[at]!] ?? null)}`,
            )
            .join("\n")
        : fitLines(
            [
              names.map(({ name, type }) => `${name} (${type})`).join(", "),
              ...rows.map((row) => `[${picked.map((at) => written(row[at] ?? null)).join(", ")}]`),
            ],
            "rows",
            LIMIT,
          ),
    ].join("\n"),
  };
}

/** A table's column by its definition; a result's by its values. */
export function pickColumn(
  grid: GridPick,
  column: number,
  catalog: DatabaseCatalog | null,
  schema: string | null,
): Picked {
  const { name, type } = grid.columns[column]!;
  const relation = catalog?.relations.find(
    (each) => each.name === grid.table && each.schema === schema,
  );
  if (catalog !== null && relation !== undefined) {
    return pickRelation(catalog, relation, name);
  }
  return {
    label: `${place(grid)}.${name}`,
    what: `column ${name} of ${place(grid)}`,
    text: [
      ...from(grid),
      fitLines(
        [`${name} (${type})`, ...grid.rows.map((row) => written(row[column] ?? null))],
        "values",
        LIMIT,
      ),
    ].join("\n"),
  };
}

export function pickRelation(
  catalog: DatabaseCatalog,
  relation: DatabaseCatalog["relations"][number],
  column: string | null = null,
): Picked {
  const name =
    relation.schema === "public" || relation.schema === catalog.database
      ? relation.name
      : `${relation.schema}.${relation.name}`;
  return {
    label: column === null ? name : `${name}.${column}`,
    what: column === null ? `${relation.kind} ${name}` : `column ${column} of ${name}`,
    text: relationText(catalog, relation, column),
  };
}

export function pickSchema(catalog: DatabaseCatalog, name: string, schema: string | null): Picked {
  const inside = ({ schema: each }: { readonly schema: string }) =>
    schema === null || each === schema;
  const relations = catalog.relations.filter(inside);
  return {
    label: `${schema ?? name} schema`,
    what: `${schema === null ? "the whole structure" : `schema ${schema}`}, ${count(relations.length, "table")}`,
    text: catalogText(
      {
        ...catalog,
        relations,
        foreignKeys: catalog.foreignKeys.filter((link) => inside(link.from) || inside(link.to)),
      },
      LIMIT,
    ),
  };
}

export const pickQuery = (text: string, name: string | null): Picked => ({
  label: name ?? short(text),
  what: "query",
  text,
});

/** A query with what came of it: its rows, plan, message or error. */
export function pickResult(result: DatabaseRunResult): Picked {
  const query = ["query:", result.statement.trim(), ""];
  switch (result.kind) {
    case "error":
      return {
        label: `Error: ${short(result.message)}`,
        what: "query that failed",
        text: [...query, `error: ${result.message}`, result.hint ?? ""].join("\n").trimEnd(),
      };
    case "message":
      return {
        label: short(result.statement),
        what: "query and its answer",
        text: [...query, `answer (${result.ms} ms):`, result.text.slice(0, LIMIT)].join("\n"),
      };
    case "documents":
      return {
        label: `${count(result.documents.length, "document")}: ${short(result.statement, 28)}`,
        what: `query and ${count(result.documents.length, "document")} it found`,
        text: [
          ...query,
          fitLines(
            [`${result.ms} ms${result.more ? ", more are left" : ""}`, ...result.documents],
            "documents",
            LIMIT,
          ),
        ].join("\n"),
      };
    case "rows": {
      if (result.columns[0]?.name === "QUERY PLAN") {
        return {
          label: `Plan: ${short(result.statement.replace(/^explain\s*\([^)]*\)\s*/i, ""), 28)}`,
          what: "query plan",
          text: [...query, "plan:", result.rows.map(([line]) => line ?? "").join("\n")].join("\n"),
        };
      }
      const { text } = pickRows(
        { table: null, columns: result.columns, rows: result.rows, query: result.statement },
        { top: 0, bottom: result.rows.length - 1, left: 0, right: result.columns.length - 1 },
      );
      return {
        label: `${count(result.rows.length, "row")}: ${short(result.statement, 28)}`,
        what: `query and ${count(result.rows.length, "row")} it found${result.more ? ", more are left" : ""}`,
        text,
      };
    }
  }
}

/** One line of a report, such as a slow query or a lock; or all of it. */
export function pickReport(report: DatabaseReport, row: number | null): Picked {
  const { columns, note, rows, title } = report;
  if (row === null) {
    return {
      label: title,
      what: `report "${title}"`,
      text: fitLines(
        [
          ...(note === null ? [] : [note]),
          columns.join(", "),
          ...rows.map((each) => `[${each.map(written).join(", ")}]`),
        ],
        "rows",
        LIMIT,
      ),
    };
  }
  const values = rows[row]!;
  // Most reports start with a number that says little by itself.
  const telling = columns.findIndex((name) =>
    /^(query|command|name|table|index|collection)$/i.test(name),
  );
  const named = values[telling] || values.find((value) => value !== null && value !== "");
  return {
    label: `${title}: ${short(named ?? "row", 28)}`,
    what: `one line of "${title}"`,
    text: columns.map((name, at) => `${name}: ${values[at] ?? "null"}`).join("\n"),
  };
}

export function pickDocument(collection: string, document: string): Picked {
  const { _id: id } = JSON.parse(document) as { readonly _id?: unknown };
  const plain =
    typeof id === "object" && id !== null ? String(Object.values(id)[0] ?? "") : String(id ?? "");
  return {
    label: `${collection} ${short(plain, 28)}`.trim(),
    what: `document of ${collection}`,
    text: document,
  };
}

export function pickKey(input: {
  readonly name: string;
  readonly type: string;
  readonly ttl: number | null;
  readonly columns: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly length: number | null;
}): Picked {
  const { columns, length, name, rows, ttl, type } = input;
  return {
    label: short(name),
    what: `${type} key`,
    text: [
      `key: ${name}`,
      `type: ${type}`,
      `expires: ${ttl === null ? "never" : `in ${ttl} seconds`}`,
      ...(length === null || type === "string" ? [] : [`entries: ${length}`]),
      "",
      type === "string"
        ? (rows[0]?.[0] ?? "").slice(0, LIMIT)
        : fitLines(
            [columns.join(", "), ...rows.map((row) => `[${row.map(written).join(", ")}]`)],
            "entries",
            LIMIT,
          ),
    ].join("\n"),
  };
}
