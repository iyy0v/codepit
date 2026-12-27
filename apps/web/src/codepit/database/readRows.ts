import Papa from "papaparse";

import type { GridRow } from "./DataGrid";

export interface ImportedRows {
  readonly columns: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<GridRow>;
}

/** Keeps numbers that JavaScript would round, such as large ids, as they are written. */
function exact(_key: string, value: unknown, context?: { readonly source?: string }) {
  const { rawJSON } = JSON as unknown as { readonly rawJSON?: (text: string) => unknown };
  const source = context?.source;
  return typeof value === "number" && source !== undefined && String(value) !== source && rawJSON
    ? rawJSON(source)
    : value;
}
const parse = (text: string) => JSON.parse(text, exact) as unknown;

/** `[…]`, or one value per line. */
function jsonTexts(text: string): ReadonlyArray<unknown> {
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) return parse(trimmed) as ReadonlyArray<unknown>;
  try {
    return [parse(trimmed)];
  } catch {
    return trimmed
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => parse(line));
  }
}

const asText = (value: unknown) => {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : JSON.stringify(value);
};

/** Reads a CSV or JSON file; `documents` keeps each JSON value whole. */
export function readRows(name: string, text: string, documents: boolean): ImportedRows {
  const content = text.replace(/^\uFEFF/, "");
  if (documents || /\.(json|jsonl|ndjson)$/i.test(name) || /^\s*[[{]/.test(content)) {
    const values = jsonTexts(content);
    if (values.some((value) => typeof value !== "object" || value === null)) {
      throw new Error("The file has to hold a list of objects.");
    }
    if (documents) {
      return { columns: ["document"], rows: values.map((value) => [JSON.stringify(value)]) };
    }
    const objects = values as ReadonlyArray<Readonly<Record<string, unknown>>>;
    const columns = [...new Set(objects.flatMap((each) => Object.keys(each)))];
    return { columns, rows: objects.map((each) => columns.map((key) => asText(each[key]))) };
  }
  const { data, errors } = Papa.parse<string[]>(content, { skipEmptyLines: true });
  const [problem] = errors.filter(({ code }) => code !== "UndetectableDelimiter");
  if (problem !== undefined) {
    throw new Error(`Line ${(problem.row ?? 0) + 1}: ${problem.message}`);
  }
  const [columns = [], ...rows] = data;
  const uneven = rows.findIndex((row) => row.length !== columns.length);
  if (uneven !== -1) {
    throw new Error(
      `Row ${uneven + 2} has ${rows[uneven]!.length} values, but the header has ${columns.length}.`,
    );
  }
  return { columns, rows };
}
