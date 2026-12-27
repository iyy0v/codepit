// oxlint-disable effecttsgo/extends-native-error -- Runs in the database worker, a plain Node process without an Effect runtime.
// Codepit: what every kind of database can be asked, inside the worker process.
import {
  DATABASE_LOCKED,
  type DatabaseAnswer,
  type DatabaseCall,
  type DatabaseRunResult,
  type DatabaseTarget,
} from "@codepit/contracts/codepitDatabase";

export interface OpenRequest {
  readonly target: DatabaseTarget;
  readonly password: string;
  /** Its server runs in this container, whose own tools can make backups. */
  readonly container: string | null;
}

export interface CallRequest {
  readonly id: number;
  readonly call: DatabaseCall;
  readonly write: boolean;
  readonly confirmed: boolean;
  /** Where backups go. */
  readonly folder: string;
}

export type WorkerReply =
  | { readonly id: number; readonly answer: DatabaseAnswer }
  | { readonly id: number; readonly error: string };

export interface CallContext {
  readonly write: boolean;
  /** The user has seen the risks and wants it all the same. */
  readonly confirmed: boolean;
}

export interface Driver {
  readonly call: (call: DatabaseCall, context: CallContext) => Promise<DatabaseAnswer>;
  /** Writes everything in the database to the file. */
  readonly backup: (file: string) => Promise<void>;
  readonly restore: (file: string) => Promise<void>;
  /** What a backup's file name ends with. */
  readonly backupExtension: string;
  readonly close: () => Promise<void>;
}

/** Said to the user as it is. */
export class DatabaseProblem extends Error {}

export function requireWrite(context: CallContext) {
  if (!context.write) throw new DatabaseProblem(DATABASE_LOCKED);
}

export function unsupported(call: DatabaseCall): never {
  throw new DatabaseProblem(`This kind of database doesn't support "${call.op}".`);
}

/** One page or result never holds more than this many characters. */
const RESULT_BUDGET = 6_000_000;

const CLIPPED = 2_000;

/** Cuts long values short, and says which ones. */
export function clipRows(rows: ReadonlyArray<ReadonlyArray<string | null>>) {
  const clipped: Array<[number, number]> = [];
  const short = rows.map((row, at) =>
    row.map((value, column) => {
      if (value === null || value.length <= CLIPPED) return value;
      clipped.push([at, column]);
      return value.slice(0, CLIPPED);
    }),
  );
  return { rows: short, clipped };
}

/** As many rows as fit the budget; at least one. */
export function withinBudget<T>(
  rows: ReadonlyArray<T>,
  size: (row: T) => number,
): ReadonlyArray<T> {
  let total = 0;
  const end = rows.findIndex((row, at) => {
    total += size(row);
    return at > 0 && total > RESULT_BUDGET;
  });
  return end === -1 ? rows : rows.slice(0, end);
}

export const rowSize = (row: ReadonlyArray<string | null>) =>
  row.reduce((total, value) => total + (value?.length ?? 0) + 3, 0);

export const since = (start: number) => Math.round((performance.now() - start) * 10) / 10;

export function failedRun(
  statement: string,
  start: number,
  error: unknown,
  position: number | null = null,
  hint: string | null = null,
): DatabaseRunResult {
  return {
    kind: "error",
    statement,
    message: messageOf(error),
    hint,
    position,
    ms: since(start),
  };
}

export function messageOf(error: unknown): string {
  if (error instanceof AggregateError && error.message === "") {
    return error.errors.map(messageOf).join("; ");
  }
  return error instanceof Error ? error.message || error.name : String(error);
}
