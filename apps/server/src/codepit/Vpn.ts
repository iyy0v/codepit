// Codepit: VPN profiles, and which folders use them. Each profile gets a network of its own, so
// projects on different VPNs work side by side and the host's own connections stay as they are.
import {
  CodepitHostError,
  type CodepitVpnActInput,
  type CodepitVpnAssignInput,
  type CodepitVpnImportInput,
  type CodepitVpnLoginInput,
  type CodepitVpnProfile,
  type CodepitVpnSetHostsInput,
  type CodepitVpnState,
  codepitFolderChoice,
  CodepitVpnHost,
  codepitVpnHostProblem,
} from "@codepit/contracts/codepit";
import { writeFileStringAtomically } from "@codepit/shared/atomicWrite";
import * as HostProcess from "@codepit/shared/HostProcess";
import { resolveCommandPaths } from "@codepit/shared/shell";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Socket from "effect/socket/Socket";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  AgentNetwork,
  type AgentNetworkShape,
  type NetworkedCommand,
  NetworkUnavailableError,
} from "../process/agentNetwork.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  accountReply,
  cleanOpenVpnProfile,
  fitsManagementLine,
  keyReply,
  type OpenVpnChallenge,
  parseManagementLine,
} from "./openvpn.ts";
import * as VpnNetwork from "./vpnNetwork.ts";
import { packageInstall, type VpnPackage } from "./vpnPackages.ts";

const Stored = Schema.Struct({
  profiles: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      hosts: Schema.optionalKey(Schema.Array(CodepitVpnHost)),
    }),
  ),
  defaultProfileId: Schema.NullOr(Schema.String),
  folders: Schema.Array(
    Schema.Struct({ path: Schema.String, profileId: Schema.NullOr(Schema.String) }),
  ),
});
type Stored = typeof Stored.Type;
const StoredJson = Schema.fromJsonString(Stored);
const decodeStored = Schema.decodeEffect(StoredJson);
const encodeStored = Schema.encodeEffect(StoredJson);

const Account = Schema.Struct({ username: Schema.String, password: Schema.String });
const AccountJson = Schema.fromJsonString(Account);
const decodeAccount = Schema.decodeEffect(AccountJson);
const encodeAccount = Schema.encodeEffect(AccountJson);

type Live = Omit<CodepitVpnProfile, "id" | "name" | "loginSaved" | "hosts">;
/** How long a push or pull waits for its VPN. */
const CONNECT_PATIENCE = "20 seconds";

const OFF: Live = { status: "off", detail: null, login: null, address: null };

interface Network {
  readonly pid: number;
  readonly folder: string;
  /** Hidden inside the network, and holds `folder`. */
  readonly parent: string;
}
interface Session {
  readonly write: (text: string) => Effect.Effect<void>;
  readonly challenge: OpenVpnChallenge | null;
}

/** Why this machine can't run VPNs, and what to install when that is the reason. */
interface Unavailable {
  readonly problem: string;
  readonly missing: ReadonlyArray<VpnPackage>;
  readonly install: NetworkedCommand | null;
}
type Host = VpnNetwork.VpnTools | Unavailable;

const PKEXEC = "/usr/bin/pkexec";
const listed = (names: ReadonlyArray<string>) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const asTyped = ({ command, args }: NetworkedCommand) =>
  ["sudo", command.replace(/^.*\//, ""), ...args].join(" ");

const isHostError = Schema.is(CodepitHostError);
const problem = (operation: string) => (cause: unknown) =>
  isHostError(cause)
    ? cause
    : new CodepitHostError({
        operation,
        detail: cause instanceof Error ? cause.message : String(cause),
      });
const failWith = (operation: string, detail: string) => new CodepitHostError({ operation, detail });

const profileSecret = (id: string) => `vpn-${id}-profile`;
const accountSecret = (id: string) => `vpn-${id}-account`;

export class Vpn extends Context.Service<
  Vpn,
  {
    readonly watch: Stream.Stream<CodepitVpnState>;
    /** Installs what the machine lacks; its owner is asked for their password on its screen. */
    readonly install: Effect.Effect<CodepitVpnState, CodepitHostError>;
    readonly importProfile: (
      input: CodepitVpnImportInput,
    ) => Effect.Effect<CodepitVpnState, CodepitHostError>;
    readonly act: (input: CodepitVpnActInput) => Effect.Effect<CodepitVpnState, CodepitHostError>;
    readonly login: (
      input: CodepitVpnLoginInput,
    ) => Effect.Effect<CodepitVpnState, CodepitHostError>;
    readonly assign: (
      input: CodepitVpnAssignInput,
    ) => Effect.Effect<CodepitVpnState, CodepitHostError>;
    readonly setHosts: (
      input: CodepitVpnSetHostsInput,
    ) => Effect.Effect<CodepitVpnState, CodepitHostError>;
    readonly network: AgentNetworkShape;
    /** Puts a command that only looks around inside each VPN's network. */
    readonly insideEach: (
      command: NetworkedCommand,
    ) => Effect.Effect<ReadonlyArray<NetworkedCommand>>;
  }
>()("codepit/codepit/Vpn") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const runner = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const environment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const layerScope = yield* Effect.scope;
  const storePath = path.join(config.stateDir, "codepit-vpn.json");

  const stored = yield* fileSystem.readFileString(storePath).pipe(
    Effect.flatMap(decodeStored),
    Effect.catch((error) =>
      (error._tag === "PlatformError" && error.reason._tag === "NotFound"
        ? Effect.void
        : Effect.logWarning("Could not read the VPN settings", { cause: error })
      ).pipe(Effect.as<Stored>({ profiles: [], defaultProfileId: null, folders: [] })),
    ),
  );
  const settings = yield* SubscriptionRef.make(stored);
  const live = yield* SubscriptionRef.make<ReadonlyMap<string, Live>>(new Map());
  const savedLogins = yield* SubscriptionRef.make<ReadonlySet<string>>(
    new Set(
      yield* Effect.filter(
        stored.profiles.map(({ id }) => id),
        (id) =>
          secrets.get(accountSecret(id)).pipe(
            Effect.map(Option.isSome),
            Effect.orElseSucceed(() => false),
          ),
      ),
    ),
  );
  const writes = yield* Semaphore.make(1);
  const starting = yield* Semaphore.make(1);
  const networks = new Map<string, Network & { readonly scope: Scope.Closeable }>();
  const connections = new Map<string, Fiber.Fiber<void>>();
  const sessions = new Map<string, Session>();
  /** Switched off by hand, so a new terminal doesn't switch it back on. */
  const keptOff = new Set<string>();

  const change = (id: string, patch: Partial<Live>) =>
    SubscriptionRef.update(live, (all) =>
      new Map(all).set(id, { ...(all.get(id) ?? OFF), ...patch }),
    );

  const save = (update: (before: Stored) => Stored) =>
    writes.withPermit(
      Effect.gen(function* () {
        const next = update(yield* SubscriptionRef.get(settings));
        yield* writeFileStringAtomically({
          filePath: storePath,
          contents: yield* encodeStored(next),
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        );
        yield* SubscriptionRef.set(settings, next);
      }),
    );

  const unavailable = (problem: string): Unavailable => ({ problem, missing: [], install: null });
  const lacking = Effect.fnUntraced(function* (missing: ReadonlyArray<VpnPackage>) {
    const osRelease = yield* fileSystem
      .readFileString("/etc/os-release")
      .pipe(Effect.orElseSucceed(() => ""));
    const install = packageInstall(osRelease, missing);
    const canInstall =
      install !== null &&
      (yield* Effect.forEach([install.command, PKEXEC], (program) =>
        fileSystem.exists(program).pipe(Effect.orElseSucceed(() => false)),
      )).every(Boolean);
    return {
      problem: `Project VPNs need ${listed(missing)}, which this machine doesn't have.`,
      missing,
      install: canInstall ? install : null,
    } satisfies Unavailable;
  });

  const findTools: Effect.Effect<Host> = Effect.gen(function* () {
    if (platform !== "linux") {
      return unavailable("Project VPNs only work when Codepit runs on Linux.");
    }
    // Debian keeps openvpn and ip where ordinary users don't look.
    const env = { ...environment, PATH: `${environment.PATH ?? ""}:/usr/sbin:/sbin:/usr/bin:/bin` };
    const find = (command: string) =>
      // Not the cached lookup: it would still miss what was just installed.
      resolveCommandPaths(command, { env, until: () => true }).pipe(
        Effect.map(([first = null]) => first),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      );
    const [nsenter, unshare, pasta, openvpn, ip] = yield* Effect.all(
      [
        find("nsenter"),
        find("unshare"),
        config.pastaPath === undefined ? find("pasta") : Effect.succeed(config.pastaPath),
        find("openvpn"),
        find("ip"),
      ],
      { concurrency: "unbounded" },
    );
    if (pasta === null || openvpn === null || nsenter === null || unshare === null || ip === null) {
      return yield* lacking([
        ...(pasta === null ? (["passt"] as const) : []),
        ...(openvpn === null ? (["openvpn"] as const) : []),
        ...(nsenter === null || unshare === null ? (["util-linux"] as const) : []),
        ...(ip === null ? (["iproute2"] as const) : []),
      ]);
    }
    const probe = yield* runner
      .run({
        command: unshare,
        args: ["--user", "--map-root-user", "--net", "true"],
        timeout: "5 seconds",
      })
      .pipe(Effect.option);
    if (Option.isNone(probe) || probe.value.code !== 0) {
      return unavailable(
        "This machine doesn't let ordinary users create private networks (user namespaces are off).",
      );
    }
    // Its exit code for --version has been 1 for most of its life.
    const version = yield* runner
      .run({ command: openvpn, args: ["--version"], timeout: "5 seconds" })
      .pipe(Effect.option);
    const numbers = Option.isSome(version)
      ? /^OpenVPN (\d+)\.(\d+)/.exec(version.value.stdout)
      : null;
    if (numbers === null) return unavailable("OpenVPN is installed but doesn't start.");
    // Older ones don't tell the route script that a VPN wants all traffic, which would then leak.
    if (Number(numbers[1]) * 100 + Number(numbers[2]) < 207) {
      return unavailable(
        `Project VPNs need OpenVPN 2.7 or newer. This machine has ${numbers[1]}.${numbers[2]}.`,
      );
    }
    return {
      shell: "/bin/sh",
      nsenter,
      unshare,
      pasta,
      openvpn,
    } satisfies VpnNetwork.VpnTools;
  });
  const host = yield* SubscriptionRef.make<Host>(unavailable(""));
  const installing = yield* SubscriptionRef.make(false);
  const checking = yield* Semaphore.make(1);
  /** Looks again until everything is there, so installing by hand needs no restart. */
  const tools = checking.withPermit(
    Effect.gen(function* () {
      const before = yield* SubscriptionRef.get(host);
      if (!("problem" in before)) return before;
      const found = yield* findTools;
      yield* SubscriptionRef.set(host, found);
      return found;
    }),
  );
  const requireTools = Effect.gen(function* () {
    const found = yield* tools;
    return "problem" in found ? yield* failWith("use a VPN", found.problem) : found;
  });

  const installMissing = Effect.gen(function* () {
    const found = yield* tools;
    if (!("problem" in found)) return;
    if (found.install === null) return yield* failWith("install packages", found.problem);
    const byHand = `Run this in a terminal on that machine: ${asTyped(found.install)}`;
    const { code, stderr, stdout } = yield* runner.run({
      command: PKEXEC,
      args: [found.install.command, ...found.install.args],
      timeout: "15 minutes",
      outputMode: "truncate",
    });
    // pkexec's own codes for a closed prompt, and for one it couldn't show or that failed.
    if (code === 126) {
      return yield* failWith("install packages", "The password prompt was closed.");
    }
    if (code === 127) {
      return yield* failWith(
        "install packages",
        `The machine running Codepit couldn't confirm your password. ${byHand}`,
      );
    }
    if (code !== 0) {
      const reason = (stderr.trim() || stdout.trim()).split("\n").slice(-3).join("\n");
      return yield* failWith("install packages", `${reason}\n${byHand}`.trim());
    }
    yield* tools;
  });

  const spawn = ({ command, args }: NetworkedCommand) =>
    spawner.spawn(
      ChildProcess.make(command, args, {
        env: { PATH: `${environment.PATH ?? ""}:/usr/sbin:/sbin:/usr/bin:/bin` },
        stdin: { stream: "pipe", endOnDone: false },
        forceKillAfter: "3 seconds",
      }),
    );
  const runInside = (operation: string, { command, args }: NetworkedCommand) =>
    runner.run({ command, args, timeout: "10 seconds" }).pipe(
      Effect.mapError(problem(operation)),
      Effect.flatMap((output) =>
        output.code === 0
          ? Effect.void
          : Effect.fail(failWith(operation, output.stderr.trim() || "The network setup failed.")),
      ),
    );

  /** Holds every VPN's folder, so that one mount hides them all from what runs on a VPN. */
  const runtimeFolder = yield* fileSystem
    .makeTempDirectoryScoped({
      prefix: "codepit-vpn-",
      // The management socket's path has to stay short, so this can't live in the state folder.
      ...(environment.XDG_RUNTIME_DIR ? { directory: environment.XDG_RUNTIME_DIR } : {}),
    })
    .pipe(Scope.provide(layerScope), Effect.cached);

  /** Written over, never replaced: what runs on the VPN has this very file mounted. */
  const writeHosts = Effect.fn("Vpn.writeHosts")(function* (id: string, folder: string) {
    const { profiles } = yield* SubscriptionRef.get(settings);
    const hosts = profiles.find((profile) => profile.id === id)?.hosts ?? [];
    const machine = yield* fileSystem
      .readFileString("/etc/hosts")
      .pipe(Effect.orElseSucceed(() => ""));
    // The first line that has a name wins, so the VPN's own come before the machine's.
    const own = hosts.map(({ address, names }) => `${address} ${names.join(" ")}\n`).join("");
    yield* fileSystem.writeFileString(path.join(folder, "hosts"), `${own}${machine}`);
  });

  const makeFolder = Effect.fn("Vpn.makeFolder")(function* (id: string, parent: string) {
    const folder = yield* fileSystem.makeTempDirectoryScoped({ directory: parent });
    yield* writeHosts(id, folder);
    for (const view of ["resolve", "outside"]) {
      yield* fileSystem.makeDirectory(path.join(folder, view));
      for (const name of ["resolv.conf", "stub-resolv.conf"]) {
        yield* fileSystem.writeFileString(
          path.join(folder, view, name),
          VpnNetwork.OUTSIDE_RESOLVER,
        );
      }
    }
    for (const [name, contents] of Object.entries(VpnNetwork.NETWORK_SCRIPTS)) {
      yield* fileSystem.writeFileString(path.join(folder, name), contents, { mode: 0o700 });
    }
    yield* copySshConfig(path.join(folder, "ssh")).pipe(Effect.ignore);
    return folder;
  });

  /** Only what ssh clients read; the machine's own keys in there aren't ours to copy. */
  const copySshConfig = Effect.fn("Vpn.copySshConfig")(function* (target: string) {
    const extra = yield* fileSystem
      .readDirectory("/etc/ssh/ssh_config.d")
      .pipe(Effect.orElseSucceed(() => []));
    yield* fileSystem.makeDirectory(path.join(target, "ssh_config.d"), { recursive: true });
    // Copied by content: a link would still lead to a file root owns.
    yield* Effect.forEach(
      ["ssh_config", "ssh_known_hosts", ...extra.map((name) => path.join("ssh_config.d", name))],
      (name) =>
        fileSystem.readFile(path.join("/etc/ssh", name)).pipe(
          Effect.flatMap((contents) => fileSystem.writeFile(path.join(target, name), contents)),
          Effect.ignore,
        ),
      { discard: true },
    );
  });

  const startNetwork = Effect.fn("Vpn.startNetwork")(function* (
    id: string,
    found: VpnNetwork.VpnTools,
  ) {
    const parent = yield* runtimeFolder;
    const folder = yield* makeFolder(id, parent);
    const holder = yield* spawn(
      VpnNetwork.holdNetwork(found, folder, [parent, secretsFolder(config)]),
    );
    const ready = yield* Stream.decodeText(holder.all).pipe(
      Stream.splitLines,
      Stream.takeUntil((line) => line.startsWith("ready ")),
      Stream.runCollect,
      Effect.timeout("10 seconds"),
    );
    const pid = Number(/^ready (\d+)$/.exec(ready.at(-1) ?? "")?.[1]);
    if (!Number.isInteger(pid)) {
      return yield* failWith("start the VPN's network", ready.join("\n") || "It didn't start.");
    }
    const link = yield* spawn(VpnNetwork.connectToHost(found, pid));
    const linkOutput = yield* Stream.decodeText(link.all).pipe(
      Stream.mkString,
      Effect.orElseSucceed(() => ""),
      Effect.forkScoped,
    );
    yield* Effect.raceFirst(
      runInside("start the VPN's network", VpnNetwork.arrangeNetwork(found, pid)),
      Fiber.join(linkOutput).pipe(
        Effect.flatMap((output) =>
          Effect.fail(failWith("start the VPN's network", output.trim() || "pasta stopped.")),
        ),
      ),
    );
    return {
      pid,
      folder,
      parent,
      ended: Effect.raceFirst(Effect.exit(holder.exitCode), Effect.exit(link.exitCode)),
    };
  });

  /** Kept until the profile is removed: terminals and agents in it outlive a lost connection. */
  const requireNetwork = Effect.fn("Vpn.requireNetwork")(function* (id: string) {
    const found = yield* requireTools;
    return yield* starting.withPermit(
      Effect.gen(function* () {
        const running = networks.get(id);
        if (running !== undefined) return running;
        const scope = yield* Scope.fork(layerScope);
        const started = yield* startNetwork(id, found).pipe(
          Scope.provide(scope),
          Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
        );
        const { ended, ...rest } = started;
        const network = { ...rest, scope };
        networks.set(id, network);
        yield* ended.pipe(
          Effect.andThen(
            Effect.suspend(() => {
              if (networks.get(id) !== network) return Effect.void;
              networks.delete(id);
              return Effect.logWarning("A VPN's network ended", { id }).pipe(
                Effect.andThen(Scope.close(scope, Exit.void)),
              );
            }),
          ),
          Effect.forkIn(layerScope),
        );
        return network;
      }).pipe(Effect.uninterruptible),
    );
  });

  const savedAccount = (id: string) =>
    secrets.get(accountSecret(id)).pipe(
      Effect.flatMap((bytes) =>
        Option.isNone(bytes)
          ? Effect.succeed(null)
          : decodeAccount(new TextDecoder().decode(bytes.value)),
      ),
      Effect.orElseSucceed(() => null),
    );

  const saveLogin = Effect.fn("Vpn.saveLogin")(function* (
    id: string,
    account: typeof Account.Type,
  ) {
    yield* secrets.set(accountSecret(id), new TextEncoder().encode(yield* encodeAccount(account)));
    yield* SubscriptionRef.update(savedLogins, (all) => new Set(all).add(id));
  });
  const forgetLogin = Effect.fn("Vpn.forgetLogin")(function* (id: string) {
    yield* secrets.remove(accountSecret(id));
    yield* SubscriptionRef.update(
      savedLogins,
      (all) => new Set([...all].filter((other) => other !== id)),
    );
    const asked = (yield* SubscriptionRef.get(live)).get(id)?.login;
    if (asked) yield* change(id, { login: { ...asked, passwordSaved: false } });
  });

  /** Runs OpenVPN once and follows it until it ends. */
  const follow = Effect.fn("Vpn.follow")(function* (id: string) {
    const found = yield* requireTools;
    const { pid, folder, parent } = yield* requireNetwork(id);
    const profile = yield* secrets.get(profileSecret(id));
    if (Option.isNone(profile)) {
      return yield* failWith("connect the VPN", "Its profile is gone. Import it again.");
    }
    const profilePath = path.join(folder, "profile.ovpn");
    yield* fileSystem.writeFile(profilePath, profile.value, { mode: 0o600 });
    yield* fileSystem.remove(path.join(folder, "control"), { force: true });
    // The machine's own hosts may have changed since the network was made.
    yield* writeHosts(id, folder);

    const child = yield* spawn(VpnNetwork.runOpenVpn(found, pid, folder, parent));
    yield* Effect.addFinalizer(() =>
      runInside("disconnect the VPN", VpnNetwork.closeNetwork(found, pid)).pipe(Effect.ignore),
    );
    let lastLine = "";
    yield* Stream.decodeText(child.all).pipe(
      Stream.splitLines,
      Stream.runForEach((line) =>
        Effect.sync(() => {
          // The settings a server pushes and the reasons for a failure; never the login.
          if (/error|failed|cannot|unrecognized/i.test(line)) lastLine = line;
        }),
      ),
      Effect.ignore,
      Effect.forkScoped,
    );

    const socket = yield* NodeSocket.makeNet({ path: path.join(folder, "control") });
    const dial = Effect.gen(function* () {
      const pull = yield* Socket.readerString(socket);
      return { pull, writer: yield* socket.writer };
    });
    const connection = yield* Effect.raceFirst(
      dial.pipe(Effect.retry({ times: 200, schedule: Schedule.spaced("50 millis") })),
      Effect.exit(child.exitCode).pipe(
        Effect.andThen(Effect.sleep("50 millis")),
        Effect.andThen(
          Effect.failSync(() => failWith("connect the VPN", lastLine || "OpenVPN didn't start.")),
        ),
      ),
    );
    const write = (text: string) => connection.writer.write(text).pipe(Effect.ignore);
    // OpenVPN has read it by now, and it holds a private key.
    yield* fileSystem.remove(profilePath, { force: true });
    yield* write("state on\nhold release\n");

    let refused = false;
    let next: OpenVpnChallenge | null = null;
    let fatal: string | null = null;
    const handle = Effect.fnUntraced(function* (line: string) {
      const event = parseManagementLine(line);
      if (event === null) return;
      switch (event.kind) {
        case "hold":
          // OpenVPN leaves its pause between attempts to whoever releases it. Without one, a server
          // that says no gets hundreds of logins a second.
          yield* Effect.sleep(Duration.seconds(event.seconds)).pipe(
            Effect.andThen(write("hold release\n")),
            Effect.forkScoped,
          );
          return;
        case "fatal":
          fatal = event.message;
          return;
        case "refused":
          refused = event.challenge === null;
          next = event.challenge;
          return;
        case "ask-account": {
          const challenge: OpenVpnChallenge | null = next ?? event.challenge;
          next = null;
          const account = yield* savedAccount(id);
          if (account !== null && challenge === null && !refused) {
            return yield* write(accountReply({ ...account, code: "", challenge }));
          }
          sessions.set(id, { write, challenge });
          return yield* change(id, {
            login: {
              kind: "account",
              username:
                challenge?.kind === "dynamic" ? challenge.username : (account?.username ?? null),
              passwordSaved: account !== null,
              needsPassword: challenge?.kind !== "dynamic",
              codeLabel: challenge?.label ?? null,
              refused,
            },
            ...((yield* SubscriptionRef.get(live)).get(id)?.status === "on"
              ? {}
              : { status: "login" as const, detail: null }),
          });
        }
        case "ask-key":
          sessions.set(id, { write, challenge: null });
          return yield* change(id, {
            status: "login",
            detail: null,
            login: {
              kind: "key",
              username: null,
              passwordSaved: false,
              needsPassword: true,
              codeLabel: null,
              refused,
            },
          });
        case "state":
          if (event.name === "CONNECTED") {
            refused = false;
            sessions.delete(id);
            return yield* change(id, {
              status: "on",
              detail: null,
              login: null,
              address: event.address || null,
            });
          }
          if (event.name === "EXITING") return;
          if (event.name === "RECONNECTING") {
            const silent = /tls-error|ping-restart|server_poll|connection-reset/.test(event.reason);
            return yield* change(id, {
              status: "connecting",
              address: null,
              detail: silent
                ? "The VPN server isn't answering. Still trying…"
                : event.reason === "auth-failure"
                  ? "The VPN server refused the login. Still trying…"
                  : null,
            });
          }
          return;
      }
    });
    let buffer = "";
    yield* connection.pull.pipe(
      Effect.flatMap((chunks) => {
        const lines = (buffer + chunks.join("")).split("\n");
        buffer = lines.pop() ?? "";
        return Effect.forEach(lines, (line) => handle(line.trimEnd()), { discard: true });
      }),
      Effect.forever,
      Effect.catchTags({ SocketError: () => Effect.void }),
    );
    return yield* failWith("connect the VPN", fatal ?? (lastLine || "The VPN connection ended."));
  });

  const connect = (id: string) =>
    Effect.suspend(() => {
      if (connections.has(id)) return Effect.void;
      keptOff.delete(id);
      const run = follow(id).pipe(
        Effect.scoped,
        Effect.catch((error) =>
          change(id, {
            ...OFF,
            status: "failed",
            detail: problem("connect the VPN")(error).detail,
          }),
        ),
        Effect.onInterrupt(() => change(id, OFF)),
        Effect.ensuring(
          Effect.sync(() => {
            connections.delete(id);
            sessions.delete(id);
          }),
        ),
      );
      return change(id, { ...OFF, status: "connecting" }).pipe(
        Effect.andThen(Effect.forkIn(run, layerScope)),
        Effect.tap((fiber) => Effect.sync(() => connections.set(id, fiber))),
        Effect.asVoid,
      );
    }).pipe(Effect.uninterruptible);

  const disconnect = Effect.fn("Vpn.disconnect")(function* (id: string) {
    keptOff.add(id);
    const running = connections.get(id);
    if (running !== undefined) yield* Fiber.interrupt(running);
    yield* change(id, OFF);
  });

  /** The repository a linked worktree belongs to. */
  const mainRepository = Effect.fn("Vpn.mainRepository")(function* (folder: string) {
    for (let at = folder; ; at = path.dirname(at)) {
      const git = path.join(at, ".git");
      const stat = yield* fileSystem.stat(git).pipe(Effect.option);
      if (Option.isSome(stat)) {
        if (stat.value.type !== "File") return null;
        const text = yield* fileSystem.readFileString(git).pipe(Effect.orElseSucceed(() => ""));
        const linked = /^gitdir: (.+)\/\.git\/worktrees\/[^/]+\s*$/.exec(text)?.[1];
        return linked === undefined ? null : path.resolve(at, linked);
      }
      if (path.dirname(at) === at) return null;
    }
  });

  const profileFor = Effect.fn("Vpn.profileFor")(function* (cwd: string) {
    const { folders, defaultProfileId } = yield* SubscriptionRef.get(settings);
    if (folders.length === 0) return defaultProfileId;
    const own = codepitFolderChoice(folders, path.resolve(cwd));
    if (own !== undefined) return own.profileId;
    const repository = yield* mainRepository(path.resolve(cwd));
    const inherited = repository === null ? undefined : codepitFolderChoice(folders, repository);
    return inherited === undefined ? defaultProfileId : inherited.profileId;
  });

  const enter: AgentNetworkShape["enter"] = Effect.fn("Vpn.enter")(function* (cwd, command) {
    const id = yield* profileFor(cwd);
    if (id === null) return command;
    return yield* Effect.gen(function* () {
      const found = yield* requireTools;
      const network = yield* requireNetwork(id);
      if (!keptOff.has(id)) yield* connect(id);
      return VpnNetwork.joinNetwork(found, network.pid, command);
    }).pipe(
      Effect.mapError(problem("start the VPN's network")),
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* change(id, { status: "failed", detail: error.detail });
          return VpnNetwork.refuseCommand(
            "/bin/sh",
            `Codepit didn't start this outside its VPN. ${error.detail}`,
          );
        }),
      ),
    );
  });

  const reach: AgentNetworkShape["reach"] = Effect.fn("Vpn.reach")(
    function* (cwd, command, options) {
      const id = yield* profileFor(cwd);
      if (id === null) return command;
      if (options.offline === true) {
        return yield* Effect.zip(requireTools, requireNetwork(id)).pipe(
          Effect.map(([found, { pid }]) => VpnNetwork.joinNetwork(found, pid, command)),
          Effect.orElseSucceed(() => command),
        );
      }
      const found = yield* requireTools;
      if (options.connect && !keptOff.has(id)) {
        yield* requireNetwork(id);
        yield* connect(id);
      }
      const state = yield* SubscriptionRef.changes(live).pipe(
        Stream.map((all) => all.get(id) ?? OFF),
        Stream.filter(({ status }) => !options.connect || status !== "connecting"),
        Stream.runHead,
        Effect.timeoutOption(CONNECT_PATIENCE),
        Effect.map(Option.flatten),
      );
      const status = Option.isSome(state) ? state.value.status : "connecting";
      const network = networks.get(id);
      if (status === "on" && network !== undefined) {
        return VpnNetwork.joinNetwork(found, network.pid, command);
      }
      const { profiles } = yield* SubscriptionRef.get(settings);
      const name = profiles.find((profile) => profile.id === id)?.name ?? "this project";
      return yield* failWith(
        "use the VPN",
        {
          on: `The VPN "${name}" stopped. Connect it again in the VPN panel.`,
          login: `Log in to the VPN "${name}" first, then try again.`,
          connecting: `The VPN "${name}" is still connecting. Try again in a moment.`,
          off: `The VPN "${name}" is off. Connect it in the VPN panel, then try again.`,
          failed: `The VPN "${name}" couldn't connect. Open the VPN panel to see why.`,
        }[status],
      );
    },
    Effect.mapError(
      (error) => new NetworkUnavailableError({ detail: problem("use the VPN")(error).detail }),
    ),
  );

  const forClient = (
    { profiles, defaultProfileId, folders }: Stored,
    states: ReadonlyMap<string, Live>,
    logins: ReadonlySet<string>,
    found: Host,
    running: boolean,
  ): CodepitVpnState => ({
    unavailable: "problem" in found ? found.problem : null,
    install:
      "problem" in found && found.install !== null
        ? { packages: found.missing, command: asTyped(found.install), running }
        : null,
    profiles: profiles.map((profile) => ({
      hosts: [],
      ...profile,
      ...(states.get(profile.id) ?? OFF),
      loginSaved: logins.has(profile.id),
    })),
    defaultProfileId,
    folders,
  });
  const read = Effect.gen(function* () {
    return forClient(
      yield* SubscriptionRef.get(settings),
      yield* SubscriptionRef.get(live),
      yield* SubscriptionRef.get(savedLogins),
      yield* tools,
      yield* SubscriptionRef.get(installing),
    );
  });
  const known = Effect.fnUntraced(function* (operation: string, id: string) {
    const { profiles } = yield* SubscriptionRef.get(settings);
    if (!profiles.some((profile) => profile.id === id)) {
      return yield* failWith(operation, "This VPN was removed.");
    }
  });

  // Runs on its own: a client that leaves must not stop a package manager halfway.
  const install: Vpn["Service"]["install"] = Effect.gen(function* () {
    const started = yield* Effect.gen(function* () {
      if (yield* SubscriptionRef.getAndSet(installing, true)) return null;
      return yield* installMissing.pipe(
        Effect.ensuring(SubscriptionRef.set(installing, false)),
        Effect.forkIn(layerScope),
      );
    }).pipe(Effect.uninterruptible);
    if (started === null) {
      return yield* failWith("install packages", "An installation is already running.");
    }
    yield* Fiber.join(started);
    return yield* read;
  }).pipe(Effect.mapError(problem("install packages")), Effect.withSpan("Vpn.install"));

  const importProfile: Vpn["Service"]["importProfile"] = Effect.fn("Vpn.importProfile")(
    function* (input) {
      const cleaned = cleanOpenVpnProfile(Redacted.value(input.profile));
      if (!cleaned.ok) return yield* failWith("import the VPN", cleaned.problem);
      const id = yield* random.uuidV4();
      yield* secrets.set(profileSecret(id), new TextEncoder().encode(cleaned.profile));
      yield* save((before) => ({
        ...before,
        profiles: [...before.profiles, { id, name: input.name.trim() }],
      }));
      return yield* read;
    },
    Effect.mapError(problem("import the VPN")),
  );

  const remove = Effect.fn("Vpn.remove")(function* (id: string) {
    yield* disconnect(id);
    // Folders that used it go back to the default rather than silently to no VPN.
    yield* save((before) => ({
      profiles: before.profiles.filter((profile) => profile.id !== id),
      defaultProfileId: before.defaultProfileId === id ? null : before.defaultProfileId,
      folders: before.folders.filter((folder) => folder.profileId !== id),
    }));
    const network = networks.get(id);
    networks.delete(id);
    if (network !== undefined) yield* Scope.close(network.scope, Exit.void);
    yield* secrets.remove(profileSecret(id));
    yield* forgetLogin(id);
    keptOff.delete(id);
    yield* SubscriptionRef.update(live, (all) => {
      const next = new Map(all);
      next.delete(id);
      return next;
    });
  });

  const act: Vpn["Service"]["act"] = Effect.fn("Vpn.act")(
    function* ({ id, action }) {
      yield* known("change the VPN", id);
      if (action === "connect") {
        yield* requireTools;
        yield* connect(id);
      } else if (action === "disconnect") yield* disconnect(id);
      else if (action === "remove") yield* remove(id);
      else yield* forgetLogin(id);
      return yield* read;
    },
    Effect.mapError(problem("change the VPN")),
  );

  const login: Vpn["Service"]["login"] = Effect.fn("Vpn.login")(
    function* (input) {
      const session = sessions.get(input.id);
      const asked = (yield* SubscriptionRef.get(live)).get(input.id)?.login;
      if (session === undefined || asked === undefined || asked === null) {
        return yield* failWith("log in to the VPN", "It isn't asking for a login anymore.");
      }
      const typed = input.password === null ? null : Redacted.value(input.password);
      const saved = yield* savedAccount(input.id);
      const password = typed ?? saved?.password ?? "";
      const code = input.code === null ? "" : Redacted.value(input.code);
      if (asked.needsPassword && password === "") {
        return yield* failWith("log in to the VPN", "Enter the password.");
      }
      if (![input.username, password, code].every(fitsManagementLine)) {
        return yield* failWith("log in to the VPN", "A login can't contain line breaks.");
      }
      if (asked.kind === "account" && asked.needsPassword && input.remember) {
        yield* saveLogin(input.id, { username: input.username, password });
      }
      sessions.delete(input.id);
      const status = (yield* SubscriptionRef.get(live)).get(input.id)?.status;
      yield* change(input.id, {
        login: null,
        ...(status === "on" ? {} : { status: "connecting" as const, detail: null }),
      });
      yield* session.write(
        asked.kind === "key"
          ? keyReply(password)
          : accountReply({
              username: input.username,
              password,
              code,
              challenge: session.challenge,
            }),
      );
      return yield* read;
    },
    Effect.mapError(problem("log in to the VPN")),
  );

  const assign: Vpn["Service"]["assign"] = Effect.fn("Vpn.assign")(
    function* ({ folder, use }) {
      if (use.kind === "profile") yield* known("choose the VPN", use.id);
      const profileId = use.kind === "profile" ? use.id : null;
      // Without the tools the choice is still saved, and the panel says what is missing.
      const connectChosen =
        profileId === null || "problem" in (yield* tools) ? Effect.void : connect(profileId);
      if (folder === null) {
        yield* save((before) => ({ ...before, defaultProfileId: profileId }));
        yield* connectChosen;
        return yield* read;
      }
      if (!path.isAbsolute(folder)) {
        return yield* failWith("choose the VPN", "The folder has to be a full path.");
      }
      const at = path.resolve(folder);
      yield* save((before) => ({
        ...before,
        folders: [
          ...before.folders.filter((entry) => entry.path !== at),
          ...(use.kind === "inherit" ? [] : [{ path: at, profileId }]),
        ],
      }));
      yield* connectChosen;
      return yield* read;
    },
    Effect.mapError(problem("choose the VPN")),
  );

  const setHosts: Vpn["Service"]["setHosts"] = Effect.fn("Vpn.setHosts")(
    function* ({ id, hosts }) {
      yield* known("save the hosts", id);
      for (const index of hosts.keys()) {
        const wrong = codepitVpnHostProblem(hosts, index);
        if (wrong !== null) return yield* failWith("save the hosts", wrong);
      }
      yield* save((before) => ({
        ...before,
        profiles: before.profiles.map((profile) =>
          profile.id === id ? { ...profile, hosts } : profile,
        ),
      }));
      const network = networks.get(id);
      if (network !== undefined) yield* writeHosts(id, network.folder);
      return yield* read;
    },
    Effect.mapError(problem("save the hosts")),
  );

  const watch = Stream.unwrap(
    Effect.as(
      tools,
      Stream.zipLatestAll(
        SubscriptionRef.changes(settings),
        SubscriptionRef.changes(live),
        SubscriptionRef.changes(savedLogins),
        SubscriptionRef.changes(host),
        SubscriptionRef.changes(installing),
      ).pipe(Stream.map((parts) => forClient(...parts))),
    ),
  );

  return Vpn.of({
    watch,
    install,
    importProfile,
    act,
    login,
    assign,
    setHosts,
    network: {
      enter,
      reach,
      networkOf: profileFor,
      insiders: Effect.sync(() => [...networks.values()].map(({ pid }) => pid)),
    },
    insideEach: Effect.fn("Vpn.insideEach")(function* (command) {
      const found = yield* SubscriptionRef.get(host);
      if ("problem" in found) return [];
      return [...networks.values()].map(({ pid }) =>
        VpnNetwork.inspectNetwork(found, pid, command),
      );
    }),
  });
});

/** Apart from the server's other secrets, so that it can be hidden from what runs on a VPN. */
const secretsFolder = (config: ServerConfig.ServerConfig["Service"]) => `${config.secretsDir}/vpn`;

const layerSecrets = Layer.effect(
  ServerSecretStore.ServerSecretStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* ServerSecretStore.make.pipe(
      Effect.provideService(ServerConfig.ServerConfig, {
        ...config,
        secretsDir: secretsFolder(config),
      }),
    );
  }),
);

const layerService = Layer.effect(Vpn, make).pipe(Layer.provide(layerSecrets));

/** Also puts what `AgentScope` launches on the VPN of its folder. */
export const layer = Layer.effect(
  AgentNetwork,
  Effect.map(Vpn, (vpn) => vpn.network),
).pipe(Layer.provideMerge(layerService));
