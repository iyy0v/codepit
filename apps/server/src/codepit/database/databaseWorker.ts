// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- Runs in the database worker, a plain Node process without an Effect runtime.
// Codepit: one database connection in a process of its own. That lets it join its project's VPN,
// and keeps a huge result or a stuck driver away from the server. It reads one JSON request a line,
// the first of which opens the connection, answers the same way, and ends with its input.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeTimersPromises from "node:timers/promises";

import type { DatabaseAnswer, DatabaseTarget } from "@codepit/contracts/codepitDatabase";

import {
  type CallRequest,
  DatabaseProblem,
  type Driver,
  messageOf,
  type OpenRequest,
  requireWrite,
  type WorkerReply,
} from "./driver.ts";

interface Address {
  readonly host: string;
  readonly port: number;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as NodeNet.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const answers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = NodeNet.connect({ host: "127.0.0.1", port });
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });

/** Reaches the database through another machine, with the user's own SSH setup and keys. */
async function openTunnel(through: string, to: Address): Promise<Address & { close: () => void }> {
  if (through.startsWith("-")) throw new DatabaseProblem("That isn't an SSH address.");
  const port = await freePort();
  const options = [
    "BatchMode=yes",
    "ExitOnForwardFailure=yes",
    "ConnectTimeout=15",
    "ServerAliveInterval=30",
    // A shared connection of the user's would outlive this one, or end it.
    "ControlPath=none",
  ];
  const host = to.host.includes(":") ? `[${to.host}]` : to.host;
  const child = NodeChildProcess.spawn(
    "ssh",
    [
      "-N",
      ...options.flatMap((option) => ["-o", option]),
      "-L",
      `127.0.0.1:${port}:${host}:${to.port}`,
      "--",
      through,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let errors = "";
  let ended = false;
  child.stderr.setEncoding("utf8").on("data", (part: string) => {
    errors = `${errors}${part}`.slice(-2_000);
  });
  child.on("error", (error) => {
    errors = error.message;
    ended = true;
  });
  child.on("close", () => {
    ended = true;
  });
  process.on("exit", () => child.kill());
  for (let waited = 0; waited < 20_000 && !ended; waited += 100) {
    if (await answers(port)) return { host: "127.0.0.1", port, close: () => child.kill() };
    await NodeTimersPromises.setTimeout(100);
  }
  child.kill();
  throw new DatabaseProblem(`SSH: ${errors.trim() || "the other machine didn't answer."}`);
}

async function open(request: OpenRequest): Promise<Driver> {
  const { target } = request;
  const manyHosts = target.srv || target.host.includes(",");
  if (target.ssh !== null && manyHosts) {
    throw new DatabaseProblem("SSH only works with a single host and port.");
  }
  const tunnel =
    target.ssh === null
      ? null
      : await openTunnel(target.ssh, { host: target.host, port: target.port });
  const address = tunnel ?? { host: target.host, port: target.port };
  try {
    const driver = await openDriver(target, request, address, tunnel !== null);
    return {
      ...driver,
      close: async () => {
        await driver.close();
        tunnel?.close();
      },
    };
  } catch (error) {
    tunnel?.close();
    throw error;
  }
}

// Each engine's library loads only for its own connections.
async function openDriver(
  target: DatabaseTarget,
  request: OpenRequest,
  address: Address,
  tunnelled: boolean,
): Promise<Driver> {
  switch (target.engine) {
    case "postgres":
      return (await import("./postgres.ts")).openPostgres(request, address);
    case "mongodb":
      return (await import("./mongo.ts")).openMongo(request, tunnelled ? address : null);
    case "redis":
      return (await import("./redis.ts")).openRedis(request, address);
  }
}

async function backups(driver: Driver, folder: string): Promise<DatabaseAnswer> {
  const names = await NodeFSP.readdir(folder).catch(() => []);
  const found = await Promise.all(
    names
      .filter((name) => name.endsWith(driver.backupExtension))
      .map(async (file) => {
        const path = NodePath.join(folder, file);
        const { size, mtimeMs } = await NodeFSP.stat(path);
        return { file, path, bytes: size, createdAt: mtimeMs };
      }),
  );
  return { op: "backups", backups: found.sort((a, b) => b.createdAt - a.createdAt) };
}

async function answer(driver: Driver, request: CallRequest): Promise<DatabaseAnswer> {
  const { call, folder } = request;
  switch (call.op) {
    case "backups":
      return backups(driver, folder);
    case "backup": {
      await NodeFSP.mkdir(folder, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "-");
      const path = NodePath.join(folder, `${stamp}${driver.backupExtension}`);
      try {
        // Only a finished backup gets its name.
        await driver.backup(`${path}.part`);
        await NodeFSP.rename(`${path}.part`, path);
      } catch (error) {
        await NodeFSP.rm(`${path}.part`, { force: true });
        throw error;
      }
      return backups(driver, folder);
    }
    case "restore":
    case "remove-backup": {
      if (
        NodePath.basename(call.file) !== call.file ||
        !call.file.endsWith(driver.backupExtension)
      ) {
        throw new DatabaseProblem("That isn't one of this connection's backups.");
      }
      const path = NodePath.join(folder, call.file);
      if (call.op === "remove-backup") {
        await NodeFSP.rm(path);
        return backups(driver, folder);
      }
      requireWrite(request);
      if (!request.confirmed) {
        return { op: "confirm", risks: ["Replaces what is in the database with the backup"] };
      }
      await driver.restore(path);
      return { op: "done" };
    }
    default:
      return driver.call(call, request);
  }
}

export function runDatabaseWorker(): void {
  const reply = (message: WorkerReply) => process.stdout.write(`${JSON.stringify(message)}\n`);
  // A lost connection shows on the next call; it mustn't end the process before it can say so.
  process.on("uncaughtException", (error) => process.stderr.write(`${messageOf(error)}\n`));
  let driver: Promise<Driver> | undefined;
  const lines = NodeReadline.createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (driver === undefined) {
      driver = open(JSON.parse(line) as OpenRequest);
      driver.then(
        () => reply({ id: 0, answer: { op: "done" } }),
        (error: unknown) => reply({ id: 0, error: messageOf(error) }),
      );
      return;
    }
    const request = JSON.parse(line) as CallRequest;
    driver
      .then((opened) => answer(opened, request))
      .then(
        (done) => reply({ id: request.id, answer: done }),
        (error: unknown) => reply({ id: request.id, error: messageOf(error) }),
      );
  });
  lines.on("close", () => {
    const stop = () => process.exit(0);
    // Whatever still runs is given up.
    setTimeout(stop, 2_000).unref();
    if (driver === undefined) stop();
    else driver.then((opened) => opened.close()).then(stop, stop);
  });
}
