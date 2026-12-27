// oxlint-disable effecttsgo/node-builtin-import -- Runs in the database worker, a plain Node process without an Effect runtime.
// Codepit: PostgreSQL backups with the server's own tools: from its container when it runs in one,
// so that the versions match, else from this machine.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeStreamPromises from "node:stream/promises";

import type { DatabaseTarget } from "@codepit/contracts/codepitDatabase";
import type pg from "pg";

import { DatabaseProblem } from "./driver.ts";

interface Tools {
  readonly settings: pg.ClientConfig;
  readonly container: string | null;
  readonly target: DatabaseTarget;
}

function start({ settings, container, target }: Tools, tool: string, args: ReadonlyArray<string>) {
  const account = [
    `--username=${settings.user!}`,
    `--dbname=${settings.database!}`,
    "--no-password",
  ];
  const secret = { PGPASSWORD: settings.password as string };
  return container !== null
    ? NodeChildProcess.spawn(
        "docker",
        ["exec", "-i", "-e", "PGPASSWORD", container, tool, ...account, ...args],
        { env: { ...process.env, ...secret } },
      )
    : NodeChildProcess.spawn(
        tool,
        [`--host=${settings.host!}`, `--port=${settings.port!}`, ...account, ...args],
        {
          env: {
            ...process.env,
            ...secret,
            PGCONNECT_TIMEOUT: "15",
            // The address may be a tunnel's, so only the certificate itself can be checked.
            PGSSLMODE:
              target.tls === "off" ? "prefer" : target.tls === "on" ? "require" : "verify-ca",
          },
        },
      );
}

async function finished(child: ReturnType<typeof start>, tool: string, streams: Promise<unknown>) {
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (part: string) => {
    errors = `${errors}${part}`.slice(-4_000);
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "ENOENT"
          ? new DatabaseProblem(`This needs "${tool}", which this machine doesn't have.`)
          : error,
      );
    });
    child.on("close", resolve);
    // The tool says why it stopped; a broken pipe is only the sign of it.
    streams.catch(() => undefined);
  });
  if (code !== 0) throw new DatabaseProblem(errors.trim() || `${tool} failed.`);
  await streams;
}

export async function backup(tools: Tools, file: string) {
  const child = start(tools, "pg_dump", ["--format=custom"]);
  await finished(
    child,
    "pg_dump",
    NodeStreamPromises.pipeline(child.stdout, NodeFS.createWriteStream(file, { mode: 0o600 })),
  );
}

export async function restore(tools: Tools, file: string) {
  const child = start(tools, "pg_restore", [
    "--clean",
    "--if-exists",
    "--no-owner",
    "--single-transaction",
  ]);
  child.stdout.resume();
  await finished(
    child,
    "pg_restore",
    NodeStreamPromises.pipeline(NodeFS.createReadStream(file), child.stdin),
  );
}
