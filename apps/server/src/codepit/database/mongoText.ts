// oxlint-disable effecttsgo/extends-native-error, effecttsgo/global-date -- Runs in the database worker, a plain Node process without an Effect runtime.
// Codepit: reads the part of the MongoDB shell's language that queries use, without running any
// JavaScript: `db.<collection>.<method>(…).<method>(…)`, with arguments written as in the shell.
import { BSON } from "mongodb";

const { EJSON } = BSON;

export interface MongoCall {
  readonly name: string;
  readonly args: ReadonlyArray<unknown>;
}
export interface MongoStatement {
  readonly text: string;
  readonly start: number;
  /** Null for a command on the database itself. */
  readonly collection: string | null;
  readonly calls: ReadonlyArray<MongoCall>;
}

export class MongoTextError extends Error {
  readonly position: number;
  constructor(message: string, position: number) {
    super(message);
    this.position = position;
  }
}

function dateOf(value: unknown) {
  const date = new Date(value === undefined ? Date.now() : (value as string | number));
  if (Number.isNaN(date.getTime())) throw new TypeError(`"${String(value)}" isn't a date.`);
  return { $date: date.toISOString() };
}

/** Shell constructors, as the extended JSON they stand for. */
const CONSTRUCTORS: Record<string, (args: ReadonlyArray<unknown>) => unknown> = {
  ObjectId: ([id]) => ({ $oid: String(id) }),
  ISODate: ([date]) => dateOf(date),
  Date: ([date]) => dateOf(date),
  NumberLong: ([value]) => ({ $numberLong: String(value) }),
  Long: ([value]) => ({ $numberLong: String(value) }),
  NumberInt: ([value]) => ({ $numberInt: String(value) }),
  Int32: ([value]) => ({ $numberInt: String(value) }),
  Double: ([value]) => ({ $numberDouble: String(value) }),
  NumberDecimal: ([value]) => ({ $numberDecimal: String(value) }),
  Decimal128: ([value]) => ({ $numberDecimal: String(value) }),
  UUID: ([value]) => ({ $uuid: String(value) }),
  Timestamp: ([value]) =>
    typeof value === "object" && value !== null
      ? { $timestamp: value }
      : { $timestamp: { t: Number(value), i: 1 } },
};
const CONSTANTS: Record<string, unknown> = {
  true: true,
  false: false,
  null: null,
  undefined: null,
  NaN: { $numberDouble: "NaN" },
  Infinity: { $numberDouble: "Infinity" },
};

class Reader {
  at = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }

  fail(message: string): never {
    throw new MongoTextError(message, Math.min(this.at, this.text.length));
  }
  space() {
    const found = /^(?:\s|\/\/[^\n]*|\/\*[^]*?\*\/)+/.exec(this.text.slice(this.at));
    this.at += found?.[0].length ?? 0;
  }
  peek(token: string) {
    this.space();
    return this.text.startsWith(token, this.at);
  }
  take(token: string) {
    if (!this.peek(token)) return false;
    this.at += token.length;
    return true;
  }
  expect(token: string) {
    if (!this.take(token)) this.fail(`Expected "${token}".`);
  }
  name() {
    this.space();
    const found = /^[A-Za-z_$][\w$]*/.exec(this.text.slice(this.at));
    if (found === null) return null;
    this.at += found[0].length;
    return found[0];
  }

  string(): string {
    const quote = this.text[this.at];
    let value = "";
    this.at += 1;
    while (this.text[this.at] !== quote) {
      if (this.at >= this.text.length) this.fail("This text has no closing quote.");
      if (this.text[this.at] !== "\\") {
        value += this.text[this.at];
        this.at += 1;
        continue;
      }
      const escape = /^\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([^]))/.exec(
        this.text.slice(this.at),
      );
      if (escape === null) this.fail("This escape isn't complete.");
      const code = escape[1] ?? escape[2];
      const plain: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
      value +=
        code === undefined
          ? (plain[escape[3]!] ?? escape[3]!)
          : String.fromCharCode(Number.parseInt(code, 16));
      this.at += escape[0].length;
    }
    this.at += 1;
    return value;
  }

  value(): unknown {
    this.space();
    const char = this.text[this.at];
    if (char === undefined) this.fail("Something is missing here.");
    if (char === '"' || char === "'" || char === "`") return this.string();
    if (this.take("[")) return this.list("]");
    if (this.take("{")) {
      const entries: Array<[string, unknown]> = [];
      while (!this.take("}")) {
        this.space();
        const quoted = this.text[this.at] === '"' || this.text[this.at] === "'";
        const number = /^\d+/.exec(this.text.slice(this.at));
        const key = quoted ? this.string() : (this.name() ?? number?.[0]);
        if (key === undefined) this.fail("Expected a field name.");
        if (!quoted && number !== null) this.at += number[0].length;
        this.expect(":");
        entries.push([key, this.value()]);
        if (!this.take(",")) {
          this.expect("}");
          break;
        }
      }
      // Unlike an assignment, this keeps a field called __proto__ a plain field.
      return Object.fromEntries(entries);
    }
    if (char === "/") {
      const pattern = /^\/((?:\\.|\[(?:\\.|[^\]\n])*\]|[^/\\\n[])+)\/([a-z]*)/.exec(
        this.text.slice(this.at),
      );
      if (pattern === null) this.fail("This pattern isn't complete.");
      this.at += pattern[0].length;
      return { $regularExpression: { pattern: pattern[1]!, options: pattern[2]! } };
    }
    const number = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(this.text.slice(this.at));
    if (number !== null) {
      this.at += number[0].length;
      const parsed = Number(number[0]);
      return Number.isInteger(parsed) && !Number.isSafeInteger(parsed)
        ? { $numberLong: number[0].replace("+", "") }
        : parsed;
    }
    const start = this.at;
    let name = this.name();
    if (name === "new") name = this.name();
    if (name === null) this.fail("This isn't a value.");
    if (Object.hasOwn(CONSTANTS, name)) return CONSTANTS[name];
    if (!Object.hasOwn(CONSTRUCTORS, name)) {
      this.at = start;
      this.fail(`"${name}" isn't known here. Only values can be written, not JavaScript.`);
    }
    const args = this.take("(") ? this.list(")") : [];
    try {
      return asBson(CONSTRUCTORS[name]!(args));
    } catch (error) {
      this.at = start;
      return this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  list(end: string): unknown[] {
    const values: unknown[] = [];
    while (!this.take(end)) {
      values.push(this.value());
      if (!this.take(",")) {
        this.expect(end);
        break;
      }
    }
    return values;
  }
}

const EXTENDED = new Set([
  "$oid",
  "$date",
  "$binary",
  "$uuid",
  "$numberDecimal",
  "$regularExpression",
  "$timestamp",
  "$minKey",
  "$maxKey",
]);
/** Turns extended JSON into values. EJSON itself would make plain numbers of the typed ones. */
function asBson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(asBson);
  if (
    typeof value !== "object" ||
    value === null ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return value;
  const entries = Object.entries(value);
  const [[key, inner] = ["", undefined]] = entries;
  if (entries.length === 1) {
    if (key === "$numberLong") return BSON.Long.fromString(String(inner));
    if (key === "$numberInt") return new BSON.Int32(Number(inner));
    if (key === "$numberDouble") return new BSON.Double(Number(inner));
    if (EXTENDED.has(key))
      return (EJSON.parse(JSON.stringify({ value })) as { value: unknown }).value;
  }
  return Object.fromEntries(entries.map(([name, each]) => [name, asBson(each)]));
}

/** One value, such as a filter; `fallback` when the text is empty. */
export function parseMongoValue(text: string, fallback: unknown): unknown {
  if (text.trim() === "") return fallback;
  const reader = new Reader(text);
  const value = reader.value();
  reader.space();
  if (reader.at < text.length) reader.fail("There is something after the end.");
  return asBson(value);
}

export function parseMongoText(text: string): ReadonlyArray<MongoStatement> {
  const reader = new Reader(text);
  const statements: MongoStatement[] = [];
  for (;;) {
    while (reader.take(";"));
    reader.space();
    if (reader.at >= text.length) return statements;
    const start = reader.at;
    if (reader.name() !== "db") {
      reader.at = start;
      reader.fail('Start with "db", as in db.users.find({ age: { $gt: 30 } }).');
    }
    const path: string[] = [];
    const calls: MongoCall[] = [];
    while (reader.peek(".") || reader.peek("[")) {
      if (reader.take("[")) {
        path.push(String(reader.value()));
        reader.expect("]");
        continue;
      }
      reader.expect(".");
      const name = reader.name() ?? reader.fail("Expected a name.");
      if (!reader.take("(")) {
        if (calls.length > 0) reader.fail(`Expected "(" after ${name}.`);
        path.push(name);
        continue;
      }
      const args = reader.list(")").map(asBson);
      if (name === "getCollection" && calls.length === 0 && path.length === 0) {
        path.push(String(args[0]));
      } else calls.push({ name, args });
    }
    if (calls.length === 0) reader.fail("Say what to do, as in .find().");
    statements.push({
      text: text.slice(start, reader.at),
      start,
      collection: path.length === 0 ? null : path.join("."),
      calls,
    });
  }
}
