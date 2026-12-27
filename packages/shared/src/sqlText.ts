// Codepit: reads just enough SQL to split a text into statements and to say what each one does.
// The database itself enforces read-only; this decides what to ask the user about.

export interface SqlStatement {
  readonly text: string;
  /** Where it starts in the whole text. */
  readonly start: number;
  /** Its words outside strings, comments and quoted names, upper-cased; `(` and `)` are kept. */
  readonly words: ReadonlyArray<string>;
}

/** The end of the string, comment or quoted name that starts at `at`; `at` itself when none does. */
function skipQuoted(text: string, at: number): number {
  const until = (end: string, from: number) => {
    const found = text.indexOf(end, from);
    return found === -1 ? text.length : found + end.length;
  };
  const char = text[at];
  if (char === "-" && text[at + 1] === "-") return until("\n", at);
  if (char === "/" && text[at + 1] === "*") {
    let depth = 1;
    let end = at + 2;
    while (end < text.length && depth > 0) {
      if (text.startsWith("/*", end)) depth += 1;
      else if (text.startsWith("*/", end)) depth -= 1;
      else {
        end += 1;
        continue;
      }
      end += 2;
    }
    return end;
  }
  if (char === "'" || char === '"') {
    const escapes = char === "'" && /(?:^|[^\w$])[eE]$/.test(text.slice(Math.max(0, at - 2), at));
    let end = at + 1;
    while (end < text.length) {
      if (escapes && text[end] === "\\") end += 2;
      else if (text[end] !== char) end += 1;
      else if (text[end + 1] === char) end += 2;
      else return end + 1;
    }
    return text.length;
  }
  if (char === "$" && !/[\w$]/.test(text[at - 1] ?? "")) {
    const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(text.slice(at, at + 70));
    if (tag !== null) return until(tag[0], at + tag[0].length);
  }
  return at;
}

export function splitSql(text: string): ReadonlyArray<SqlStatement> {
  const statements: SqlStatement[] = [];
  let start = 0;
  let words: string[] = [];
  /** `BEGIN ATOMIC … END` bodies of SQL functions hold statements of their own. */
  let atomic = 0;
  const finish = (end: number) => {
    const raw = text.slice(start, end);
    if (words.length > 0) {
      const lead = raw.length - raw.trimStart().length;
      statements.push({ text: raw.trim(), start: start + lead, words });
    }
    words = [];
    atomic = 0;
  };
  let at = 0;
  while (at < text.length) {
    const quoted = skipQuoted(text, at);
    if (quoted !== at) {
      if (text[at] === "'" || text[at] === '"' || text[at] === "$") words.push("?");
      at = quoted;
      continue;
    }
    const word = /^[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/.exec(text.slice(at, at + 256));
    if (word !== null) {
      const upper = word[0].toUpperCase();
      if (upper === "ATOMIC" && words.at(-1) === "BEGIN") atomic = 1;
      else if (atomic > 0 && upper === "CASE") atomic += 1;
      else if (atomic > 0 && upper === "END") atomic -= 1;
      words.push(upper);
      at += word[0].length;
      continue;
    }
    if (text[at] === ";" && atomic === 0) {
      finish(at);
      start = at + 1;
    } else if (/[()]/.test(text[at]!)) words.push(text[at]!);
    else if (/\S/.test(text[at]!) && words.length === 0) words.push(text[at]!);
    at += 1;
  }
  finish(text.length);
  return statements;
}

/** The words that aren't inside parentheses. */
function topLevel(words: ReadonlyArray<string>): ReadonlyArray<string> {
  let depth = 0;
  return words.filter((word) => {
    if (word === "(") depth += 1;
    else if (word === ")") depth -= 1;
    else return depth === 0;
    return false;
  });
}

const READS = new Set(["SELECT", "TABLE", "VALUES", "SHOW", "EXPLAIN", "WITH", "("]);
const CHANGES = new Set(["INSERT", "UPDATE", "DELETE", "MERGE"]);

const COMMANDS = new Set(
  `ABORT ALTER ANALYZE BEGIN CALL CHECKPOINT CLOSE CLUSTER COMMENT COMMIT COPY CREATE DEALLOCATE
  DECLARE DELETE DISCARD DO DROP END EXECUTE FETCH GRANT IMPORT INSERT LISTEN LOAD LOCK MERGE MOVE
  NOTIFY PREPARE REASSIGN REFRESH REINDEX RELEASE REPACK RESET REVOKE ROLLBACK SAVEPOINT SECURITY SET
  START TRUNCATE UNLISTEN UPDATE VACUUM WAIT`.split(/\s+/),
);

/** Not a command at all, such as a typo: the database explains that best. */
export const isUnknown = ({ words }: SqlStatement) =>
  !READS.has(words[0] ?? "") && !COMMANDS.has(words[0] ?? "");

/**
 * Only reads, going by its words. Runs in a read-only transaction all the same: a function it calls
 * can write.
 */
export function onlyReads({ words }: SqlStatement): boolean {
  if (!READS.has(words[0] ?? "")) return false;
  if (words[0] === "EXPLAIN") {
    return !words.includes("ANALYZE") || !words.some((word) => CHANGES.has(word));
  }
  // `SELECT … INTO` makes a table, `FOR UPDATE` locks rows.
  const top = topLevel(words);
  if (top.includes("INTO")) return false;
  return !(words[0] === "WITH" && words.some((word) => CHANGES.has(word)));
}

/** What the statement could destroy, in words for the user; empty when nothing stands out. */
export function risksOf(statement: SqlStatement): ReadonlyArray<string> {
  const { words } = statement;
  const risks: string[] = [];
  const top = topLevel(words);
  if (top[0] === "DROP") risks.push(`Drops a ${(top[1] ?? "object").toLowerCase()}`);
  if (top[0] === "TRUNCATE") risks.push("Deletes every row of a table");
  if (top[0] === "ALTER" && top.includes("DROP")) risks.push("Drops part of a table");
  if (top[0] === "ALTER" && top.includes("TYPE") && top[1] === "TABLE") {
    risks.push("Rewrites a column and locks its table meanwhile");
  }
  if (top[0] === "DO" || top[0] === "CALL") risks.push("Runs code that can change anything");
  words.forEach((word, index) => {
    if (word !== "DELETE" && word !== "UPDATE") return;
    const before = words[index - 1];
    // `FOR UPDATE`, `ON DELETE CASCADE`, `ON CONFLICT DO UPDATE`, `GRANT UPDATE`.
    if (word === "DELETE" ? words[index + 1] !== "FROM" : before !== undefined && before !== "(") {
      if (!(word === "UPDATE" && before === ")" && words[0] === "WITH")) return;
    }
    let depth = 0;
    for (const next of words.slice(index + 1)) {
      if (next === "(") depth += 1;
      else if (next === ")") depth -= 1;
      if (depth < 0) break;
      if (depth === 0 && next === "WHERE") return;
    }
    risks.push(word === "DELETE" ? "Deletes every row of a table" : "Changes every row of a table");
  });
  return [...new Set(risks)];
}

export const quoteName = (name: string) => `"${name.replaceAll('"', '""')}"`;
export const quoteText = (value: string | null) =>
  value === null
    ? "NULL"
    : `${value.includes("\\") ? "E" : ""}'${value.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
