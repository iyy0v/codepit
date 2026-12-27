import type { DatabaseRelation, DatabaseResultColumn } from "@codepit/contracts/codepitDatabase";
import { quoteName, quoteText } from "@codepit/shared/sqlText";

import type { GridRow } from "./DataGrid";

export type ExportFormat = "csv" | "json" | "sql";

/** Writes an export part by part, so that a whole table never has to be one string. */
export interface RowWriter {
  readonly start: string;
  readonly rows: (rows: ReadonlyArray<GridRow>) => string;
  readonly end: string;
}

const csvCell = (value: string | null) =>
  // An empty text is quoted, which sets it apart from null.
  value === null
    ? ""
    : value === "" || /[",\r\n]/.test(value)
      ? `"${value.replaceAll('"', '""')}"`
      : value;

/** A value as JSON has it, without changing any that JavaScript can't hold. */
function asJsonValue(value: string | null, type: string): string {
  if (value === null) return "null";
  if (/^bool/.test(type)) return value === "t" || value === "true" ? "true" : "false";
  if (/^(smallint|integer|bigint|numeric|real|double)/.test(type) && !/\[\]$/.test(type)) {
    if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?$/.test(value)) return value;
  }
  if (/^jsonb?$|^document$/.test(type)) return value;
  return JSON.stringify(value);
}

export function rowWriter(
  format: ExportFormat,
  columns: ReadonlyArray<DatabaseResultColumn>,
  relation: DatabaseRelation | null,
): RowWriter {
  if (format === "csv") {
    return {
      start: `${columns.map(({ name }) => csvCell(name)).join(",")}\r\n`,
      rows: (rows) => rows.map((row) => `${row.map(csvCell).join(",")}\r\n`).join(""),
      end: "",
    };
  }
  if (format === "json") {
    // Documents are whole values rather than fields of one.
    const document = columns.length === 1 && columns[0]!.type === "document";
    let first = true;
    return {
      start: "[",
      rows: (rows) =>
        rows
          .map((row) => {
            const lead = first ? "\n  " : ",\n  ";
            first = false;
            if (document) return `${lead}${row[0] ?? "null"}`;
            const fields = columns.map(
              ({ name, type }, at) =>
                `${JSON.stringify(name)}: ${asJsonValue(row[at] ?? null, type)}`,
            );
            return `${lead}{ ${fields.join(", ")} }`;
          })
          .join(""),
      end: "\n]\n",
    };
  }
  const table =
    relation === null
      ? quoteName("table")
      : `${quoteName(relation.schema)}.${quoteName(relation.name)}`;
  const names = columns.map(({ name }) => quoteName(name)).join(", ");
  return {
    start: "",
    rows: (rows) => {
      const parts: string[] = [];
      for (let at = 0; at < rows.length; at += 200) {
        const values = rows
          .slice(at, at + 200)
          .map((row) => `  (${row.map(quoteText).join(", ")})`)
          .join(",\n");
        parts.push(`insert into ${table} (${names}) values\n${values};\n`);
      }
      return parts.join("");
    },
    end: "",
  };
}

export const FORMATS: Record<ExportFormat, { readonly label: string; readonly type: string }> = {
  csv: { label: "CSV", type: "text/csv" },
  json: { label: "JSON", type: "application/json" },
  sql: { label: "SQL inserts", type: "application/sql" },
};

export function saveFile(name: string, type: string, parts: ReadonlyArray<string>) {
  const url = URL.createObjectURL(new Blob([...parts], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name.replace(/[/\\:*?"<>|]+/g, "-");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
