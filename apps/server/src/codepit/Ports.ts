import { CodepitHostError, type CodepitListeningPort } from "@codepit/contracts/codepit";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { NetworkedCommand } from "../process/agentNetwork.ts";
import * as ProcessRunner from "../processRunner.ts";

interface ParsedSocket {
  readonly port: number;
  readonly address: string;
  readonly pid: number | null;
  readonly command: string | null;
}

/** Parses `ss -H -ltnp`; the process column is only present for the caller's own processes. */
export function parseSsListening(stdout: string): ReadonlyArray<ParsedSocket> {
  const seen = new Set<string>();
  return stdout.split("\n").flatMap((line): ParsedSocket[] => {
    const columns = line.trim().split(/\s+/);
    const local = columns[3];
    if (!local) return [];
    const at = local.lastIndexOf(":");
    const port = Number(local.slice(at + 1));
    if (at < 0 || !Number.isInteger(port)) return [];
    const users = columns.slice(5).join(" ");
    const pidMatch = /pid=(\d+)/.exec(users);
    const commandMatch = /\(\("([^"]+)"/.exec(users);
    const pid = pidMatch ? Number(pidMatch[1]) : null;
    // IPv4 and IPv6 sockets of one server show up as two rows.
    const key = `${port}:${pid ?? "?"}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ port, address: local.slice(0, at), pid, command: commandMatch?.[1] ?? null }];
  });
}

/** What carries ports between a VPN's network and the host; its vector builds have a suffix. */
const isRelay = ({ command }: ParsedSocket) => command !== null && /^pasta(\.|$)/.test(command);

export const listListeningPorts = Effect.fn("Codepit.listListeningPorts")(function* (
  insideEach: (command: NetworkedCommand) => Effect.Effect<ReadonlyArray<NetworkedCommand>>,
) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const fileSystem = yield* FileSystem.FileSystem;
  const list = { command: "ss", args: ["-H", "-ltnp"] };
  const run = (command: NetworkedCommand) =>
    runner.run({
      ...command,
      timeout: "10 seconds",
      maxOutputBytes: 1024 * 1024,
      outputMode: "truncate",
    });
  const [output, inside] = yield* Effect.all(
    [
      run(list).pipe(
        Effect.mapError(
          (error) => new CodepitHostError({ operation: "list ports", detail: error.message }),
        ),
      ),
      Effect.flatMap(insideEach(list), (commands) =>
        Effect.forEach(
          commands,
          (command) =>
            run(command).pipe(
              Effect.map(({ stdout }) => stdout),
              Effect.orElseSucceed(() => ""),
            ),
          { concurrency: "unbounded" },
        ),
      ),
    ],
    { concurrency: 2 },
  );
  if (output.code !== 0) {
    return {
      available: false,
      detail: output.stderr.trim() || "ss is not available on this host",
      ports: [],
    };
  }
  const ports: CodepitListeningPort[] = [];
  const sockets = [output.stdout, ...inside]
    .flatMap(parseSsListening)
    .filter((socket) => !isRelay(socket));
  for (const socket of sockets) {
    const cwd =
      socket.pid === null
        ? null
        : yield* fileSystem
            .readLink(`/proc/${socket.pid}/cwd`)
            .pipe(Effect.orElseSucceed(() => null));
    ports.push({ ...socket, cwd });
  }
  ports.sort((left, right) => left.port - right.port);
  return { available: true, detail: null, ports };
});
