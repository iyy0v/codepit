// Codepit: Redis commands as `redis-cli` takes them, and replies as it shows them.

/** Splits a line into arguments; null when a quote isn't closed. */
export function splitArguments(line: string): ReadonlyArray<string> | null {
  const args: string[] = [];
  let at = 0;
  for (;;) {
    while (/\s/.test(line[at] ?? "")) at += 1;
    if (at >= line.length) return args;
    let value = "";
    while (at < line.length && !/\s/.test(line[at]!)) {
      const quote = line[at]!;
      if (quote !== '"' && quote !== "'") {
        value += quote;
        at += 1;
        continue;
      }
      at += 1;
      while (line[at] !== quote) {
        if (at >= line.length) return null;
        if (line[at] === "\\" && quote === '"') {
          const hex = /^\\x([0-9a-fA-F]{2})/.exec(line.slice(at, at + 4));
          if (hex !== null) {
            value += String.fromCharCode(Number.parseInt(hex[1]!, 16));
            at += 4;
            continue;
          }
          const plain: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", a: "\x07" };
          value += plain[line[at + 1] ?? ""] ?? line[at + 1] ?? "";
          at += 2;
        } else if (line[at] === "\\" && line[at + 1] === "'") {
          value += "'";
          at += 2;
        } else {
          value += line[at];
          at += 1;
        }
      }
      at += 1;
    }
    args.push(value);
  }
}

export function showReply(reply: unknown, indent = ""): string {
  if (reply === null || reply === undefined) return "(nil)";
  if (typeof reply === "number" || typeof reply === "bigint") return `(integer) ${reply}`;
  if (reply instanceof Error) return `(error) ${reply.message}`;
  if (!Array.isArray(reply)) return typeof reply === "string" ? reply : JSON.stringify(reply);
  if (reply.length === 0) return "(empty)";
  const width = String(reply.length).length;
  return reply
    .map((item, at) => {
      const mark = `${String(at + 1).padStart(width)}) `;
      const inner = indent + " ".repeat(mark.length);
      return `${at === 0 ? "" : indent}${mark}${showReply(item, inner)}`;
    })
    .join("\n");
}
