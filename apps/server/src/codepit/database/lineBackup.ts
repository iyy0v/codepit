// oxlint-disable effecttsgo/node-builtin-import -- Runs in the database worker, a plain Node process without an Effect runtime.
// Codepit: backups as compressed JSON lines, for databases whose own tools are rarely installed.
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeZlib from "node:zlib";

export async function writeLines(file: string, lines: AsyncIterable<unknown>) {
  const text = async function* () {
    for await (const line of lines) yield `${JSON.stringify(line)}\n`;
  };
  await NodeStreamPromises.pipeline(
    NodeStream.Readable.from(text()),
    NodeZlib.createGzip(),
    NodeFS.createWriteStream(file, { mode: 0o600 }),
  );
}

export async function* readLines(file: string): AsyncGenerator<unknown> {
  const input = NodeFS.createReadStream(file).pipe(NodeZlib.createGunzip());
  for await (const line of NodeReadline.createInterface({ input })) {
    if (line !== "") yield JSON.parse(line) as unknown;
  }
}
