// Codepit: database answers as short text for agents, whose context is worth more than whole cells.
import type {
  DatabaseAnswer,
  DatabaseReport,
  DatabaseRunResult,
} from "@codepit/contracts/codepitDatabase";
import { fitLines } from "@codepit/shared/databaseText";

const CELL = 1_000;
export const RESULT = 40_000;

const cut = (text: string, length: number) =>
  text.length <= length ? text : `${text.slice(0, length)}… (${text.length} characters)`;
const lines = (all: ReadonlyArray<string>, what: string) => fitLines(all, what, RESULT);
/** Rows as JSON lists, which keep null and text apart. */
const row = (values: ReadonlyArray<string | null>) =>
  JSON.stringify(values.map((value) => (value === null ? null : cut(value, CELL))));

function runText(result: DatabaseRunResult): string {
  switch (result.kind) {
    case "rows":
      return lines(
        [
          `${result.rows.length} rows${result.more ? ", more are left" : ""} (${result.ms} ms)`,
          row(result.columns.map(({ name }) => name)),
          ...(result.columns[0]?.name === "QUERY PLAN"
            ? result.rows.map(([plan]) => plan ?? "")
            : result.rows.map(row)),
        ],
        "rows",
      );
    case "documents":
      return lines(
        [
          `${result.documents.length} documents${result.more ? ", more are left" : ""} (${result.ms} ms)`,
          ...result.documents.map((document) => cut(document, CELL * 4)),
        ],
        "documents",
      );
    case "message":
      return `${cut(result.text, RESULT)} (${result.ms} ms)`;
    case "error":
      return [`Error: ${result.message}`, result.hint ?? ""].filter(Boolean).join("\n");
  }
}

export const answerTexts = (answer: DatabaseAnswer): ReadonlyArray<string> =>
  answer.op === "run" ? answer.results.map(runText) : [];

const reportText = ({ columns, note, rows, title }: DatabaseReport) =>
  [title, ...(note === null ? [] : [note]), row(columns), ...rows.map(row)].join("\n");

export const tableText = (definition: string, reports: ReadonlyArray<DatabaseReport>) =>
  cut(
    [
      definition,
      // The definition has all that is in the others.
      ...reports
        .filter(
          ({ title }) =>
            definition === "" || !["Columns", "Constraints", "Indexes"].includes(title),
        )
        .map(reportText),
    ]
      .filter(Boolean)
      .join("\n\n"),
    RESULT,
  );
