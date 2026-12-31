import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

/** Codepit: host-side reads and actions behind the codepit (web/desktop only). */

export const CodepitReadHerdrSessionInput = Schema.Struct({});
export type CodepitReadHerdrSessionInput = typeof CodepitReadHerdrSessionInput.Type;

export const CodepitReadHerdrSessionResult = Schema.Struct({
  path: Schema.String,
  /** The session file's text, or null when herdr has none on this host. */
  content: Schema.NullOr(Schema.String),
});
export type CodepitReadHerdrSessionResult = typeof CodepitReadHerdrSessionResult.Type;

export class CodepitHostError extends Schema.TaggedError<CodepitHostError>()("CodepitHostError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Codepit could not ${this.operation}: ${this.detail}`;
  }
}

export const CodepitDockerContainer = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  image: Schema.String,
  /** Docker's state word: running, exited, paused, restarting, created or dead. */
  state: Schema.String,
  /** Docker's human status, such as "Up 2 hours" or "Exited (0) 3 days ago". */
  status: Schema.String,
  ports: Schema.String,
  /** The Compose project and service, when Compose started the container. */
  composeProject: Schema.NullOr(Schema.String),
  composeService: Schema.NullOr(Schema.String),
  composeWorkingDir: Schema.NullOr(Schema.String),
});
export type CodepitDockerContainer = typeof CodepitDockerContainer.Type;

export const CodepitDockerListInput = Schema.Struct({});
export type CodepitDockerListInput = typeof CodepitDockerListInput.Type;

export const CodepitDockerListResult = Schema.Struct({
  /** False when the docker command is missing or its daemon does not answer. */
  available: Schema.Boolean,
  detail: Schema.NullOr(Schema.String),
  containers: Schema.Array(CodepitDockerContainer),
});
export type CodepitDockerListResult = typeof CodepitDockerListResult.Type;

const DockerContainerId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/),
);

export const CodepitDockerAction = Schema.Literals(["start", "stop", "restart"]);
export type CodepitDockerAction = typeof CodepitDockerAction.Type;

export const CodepitDockerActionInput = Schema.Struct({
  id: DockerContainerId,
  action: CodepitDockerAction,
});
export type CodepitDockerActionInput = typeof CodepitDockerActionInput.Type;

export const CodepitDockerActionResult = Schema.Struct({});
export type CodepitDockerActionResult = typeof CodepitDockerActionResult.Type;

export const CodepitDockerLogsInput = Schema.Struct({
  id: DockerContainerId,
  tail: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
});
export type CodepitDockerLogsInput = typeof CodepitDockerLogsInput.Type;

export const CodepitDockerLogsResult = Schema.Struct({ text: Schema.String });
export type CodepitDockerLogsResult = typeof CodepitDockerLogsResult.Type;

export const CodepitListPortsInput = Schema.Struct({});
export type CodepitListPortsInput = typeof CodepitListPortsInput.Type;

export const CodepitListeningPort = Schema.Struct({
  port: Schema.Int,
  address: Schema.String,
  /** Null when the process belongs to another user and the host will not say. */
  pid: Schema.NullOr(Schema.Int),
  command: Schema.NullOr(Schema.String),
  /** The process's working folder, which ties the port to a workspace. */
  cwd: Schema.NullOr(Schema.String),
});
export type CodepitListeningPort = typeof CodepitListeningPort.Type;

export const CodepitListPortsResult = Schema.Struct({
  available: Schema.Boolean,
  detail: Schema.NullOr(Schema.String),
  ports: Schema.Array(CodepitListeningPort),
});
export type CodepitListPortsResult = typeof CodepitListPortsResult.Type;

export const CodepitUsageTotals = Schema.Struct({
  /** Input sent for the first time; cache reads and writes are counted apart. */
  inputTokens: Schema.Number,
  cacheReadTokens: Schema.Number,
  cacheWriteTokens: Schema.Number,
  /** Includes thinking. */
  outputTokens: Schema.Number,
  thinkingTokens: Schema.Number,
  /** Estimate at API prices, over the tokens whose model has a known price. */
  costUsd: Schema.Number,
  unpricedTokens: Schema.Number,
  /** Time the agent worked, without waits for the user. */
  activeMs: Schema.Number,
});
export type CodepitUsageTotals = typeof CodepitUsageTotals.Type;

export const CodepitUsageOverviewInput = Schema.Struct({
  folders: Schema.Array(Schema.String).check(Schema.isMaxLength(200)),
  /** Start of the window, in epoch milliseconds. */
  sinceMs: Schema.Number,
});
export type CodepitUsageOverviewInput = typeof CodepitUsageOverviewInput.Type;

export const CodepitUsageChat = Schema.Struct({
  /** `thread:<id>` for a Codepit chat, `session:<id>` for a Claude session outside Codepit. */
  id: Schema.String,
  /** The given folder it ran in; null when it ran in none of them. */
  folder: Schema.NullOr(Schema.String),
  title: Schema.String,
  lastMs: Schema.Number,
  messages: Schema.Int,
  totals: CodepitUsageTotals,
});
export type CodepitUsageChat = typeof CodepitUsageChat.Type;

export const CodepitUsageOverview = Schema.Struct({ chats: Schema.Array(CodepitUsageChat) });
export type CodepitUsageOverview = typeof CodepitUsageOverview.Type;

export const CodepitUsageChatInput = Schema.Struct({
  chatId: Schema.String,
  sinceMs: Schema.Number,
  /** Only the messages sent in this span, with their steps. */
  span: Schema.optional(Schema.Struct({ fromMs: Schema.Number, toMs: Schema.Number })),
});
export type CodepitUsageChatInput = typeof CodepitUsageChatInput.Type;

export const CodepitUsageStep = Schema.Struct({
  ms: Schema.Number,
  /** Set when a subagent took the step. */
  subagent: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
  model: Schema.String,
  /**
   * The step's tokens by the tools it ran. Providers bill the step as a whole, so with several
   * tools (`shared`) each one's part is estimated from the size of its results.
   */
  tools: Schema.Array(
    Schema.Struct({ name: Schema.String, tokens: Schema.Number, shared: Schema.Boolean }),
  ),
  totals: CodepitUsageTotals,
});
export type CodepitUsageStep = typeof CodepitUsageStep.Type;

export const CodepitUsageMessage = Schema.Struct({
  title: Schema.String,
  startMs: Schema.Number,
  model: Schema.String,
  totals: CodepitUsageTotals,
  /** Empty unless a span was asked for, and for agents that only report whole messages. */
  steps: Schema.Array(CodepitUsageStep),
});
export type CodepitUsageMessage = typeof CodepitUsageMessage.Type;

export const CodepitUsageChatResult = Schema.Struct({
  messages: Schema.Array(CodepitUsageMessage),
});
export type CodepitUsageChatResult = typeof CodepitUsageChatResult.Type;

export const CodepitPlanJobStatus = Schema.Literals([
  "queued",
  "starting",
  "running",
  /** Its session ended with the phase unfinished; the phases after it wait. */
  "attention",
  "completed",
  "cancelled",
]);
export type CodepitPlanJobStatus = typeof CodepitPlanJobStatus.Type;

/** One phase of a plan, run in a session of its own. */
export const CodepitPlanJob = Schema.Struct({
  id: Schema.String,
  /** The phase's `PlanNode` id, or the plan's path when the whole plan is one job. */
  nodeId: Schema.String,
  title: Schema.String,
  status: CodepitPlanJobStatus,
  threadId: Schema.NullOr(ThreadId),
  /** Why it needs attention. */
  reason: Schema.NullOr(
    Schema.Literals(["unfinished", "stopped", "failed", "launch-failed", "closed", "plan-changed"]),
  ),
  detail: Schema.NullOr(Schema.String),
});
export type CodepitPlanJob = typeof CodepitPlanJob.Type;

export const CodepitPlanRun = Schema.Struct({
  planPath: Schema.String,
  /** In the order they run, at most one per phase. Finished ones stay, to open their session. */
  jobs: Schema.Array(CodepitPlanJob),
});
export type CodepitPlanRun = typeof CodepitPlanRun.Type;

export const CodepitPlanRunSubscribeInput = Schema.Struct({ planPath: Schema.String });

export const CodepitPlanRunStartInput = Schema.Struct({
  planPath: Schema.String,
  /** The phase to run, with everything under it; null runs every unfinished phase in order. */
  nodeId: Schema.NullOr(Schema.String),
  /** The chat it is started from: sessions get its project and folder. */
  threadId: ThreadId,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  instructions: Schema.String.check(Schema.isMaxLength(20_000)),
});
export type CodepitPlanRunStartInput = typeof CodepitPlanRunStartInput.Type;

export const CodepitPlanRunActInput = Schema.Struct({
  planPath: Schema.String,
  /** `retry` runs the phase again in a new session; `skip` goes on to the next phase as it is. */
  action: Schema.Literals(["stop", "retry", "skip"]),
});
export type CodepitPlanRunActInput = typeof CodepitPlanRunActInput.Type;

/** What a VPN waits for before it can connect. */
export const CodepitVpnLogin = Schema.Struct({
  /** `account`: username and password. `key`: the password of the profile's private key. */
  kind: Schema.Literals(["account", "key"]),
  username: Schema.NullOr(Schema.String),
  /** A saved password is used when none is typed. */
  passwordSaved: Schema.Boolean,
  /** False while only a follow-up code is asked for. */
  needsPassword: Schema.Boolean,
  /** The VPN's own words for the one-time code it wants. */
  codeLabel: Schema.NullOr(Schema.String),
  refused: Schema.Boolean,
});
export type CodepitVpnLogin = typeof CodepitVpnLogin.Type;

/** One line of a hosts file: names that lead to an address without asking DNS. */
export const CodepitVpnHost = Schema.Struct({
  address: Schema.String.check(Schema.isMaxLength(64)),
  names: Schema.Array(Schema.String.check(Schema.isMaxLength(253))).check(Schema.isMaxLength(50)),
});
export type CodepitVpnHost = typeof CodepitVpnHost.Type;

export const CodepitVpnProfile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["off", "connecting", "login", "on", "failed"]),
  detail: Schema.NullOr(Schema.String),
  /** Also set while `on`, when the VPN asks again to stay connected. */
  login: Schema.NullOr(CodepitVpnLogin),
  address: Schema.NullOr(Schema.String),
  /** Its username and password are saved on the host. */
  loginSaved: Schema.Boolean,
  /** Seen only by what runs on this VPN; left out by older servers. */
  hosts: Schema.optionalKey(Schema.Array(CodepitVpnHost)),
});
export type CodepitVpnProfile = typeof CodepitVpnProfile.Type;

export const CodepitVpnState = Schema.Struct({
  /** Why VPNs can't run on this host; null when they can. */
  unavailable: Schema.NullOr(Schema.String),
  /** Set when installing packages on the host may fix that; left out by older servers. */
  install: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        packages: Schema.Array(Schema.String),
        /** What it runs as root, to show. */
        command: Schema.String,
        running: Schema.Boolean,
      }),
    ),
  ),
  profiles: Schema.Array(CodepitVpnProfile),
  /** Used by every folder without a choice of its own. */
  defaultProfileId: Schema.NullOr(Schema.String),
  /** A folder's choice covers the folders under it and its repository's worktrees; null is no VPN. */
  folders: Schema.Array(
    Schema.Struct({ path: Schema.String, profileId: Schema.NullOr(Schema.String) }),
  ),
});
export type CodepitVpnState = typeof CodepitVpnState.Type;

export const CodepitVpnSubscribeInput = Schema.Struct({});

export const CodepitVpnInstallInput = Schema.Struct({});

export const CodepitVpnImportInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  /** The text of an .ovpn file: it holds a private key, so it is stored as a secret. */
  profile: Schema.RedactedFromValue(Schema.String.check(Schema.isMaxLength(512 * 1024))),
});
export type CodepitVpnImportInput = typeof CodepitVpnImportInput.Type;

export const CodepitVpnActInput = Schema.Struct({
  id: Schema.String,
  action: Schema.Literals(["connect", "disconnect", "forget-login", "remove"]),
});
export type CodepitVpnActInput = typeof CodepitVpnActInput.Type;

export const CodepitVpnLoginInput = Schema.Struct({
  id: Schema.String,
  username: Schema.String,
  /** Null uses the saved one. */
  password: Schema.NullOr(Schema.RedactedFromValue(Schema.String)),
  code: Schema.NullOr(Schema.RedactedFromValue(Schema.String)),
  remember: Schema.Boolean,
});
export type CodepitVpnLoginInput = typeof CodepitVpnLoginInput.Type;

export const CodepitVpnSetHostsInput = Schema.Struct({
  id: Schema.String,
  /** Replaces the ones it had. */
  hosts: Schema.Array(CodepitVpnHost).check(Schema.isMaxLength(500)),
});
export type CodepitVpnSetHostsInput = typeof CodepitVpnSetHostsInput.Type;

export const CodepitVpnAssignInput = Schema.Struct({
  /** Null sets the default. */
  folder: Schema.NullOr(Schema.String),
  /** `inherit` drops the folder's own choice. */
  use: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("inherit") }),
    Schema.Struct({ kind: Schema.Literal("none") }),
    Schema.Struct({ kind: Schema.Literal("profile"), id: Schema.String }),
  ]),
});
export type CodepitVpnAssignInput = typeof CodepitVpnAssignInput.Type;

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/;
const isIpv6 = (text: string) => {
  if (!/^[\da-f:.]+$/i.test(text) || !text.includes(":")) return false;
  try {
    return new URL(`http://[${text}]/`).hostname !== "";
  } catch {
    return false;
  }
};
const HOST_NAME =
  /^(?=.{1,253}$)[a-z\d_](?:[a-z\d_-]*[a-z\d_])?(?:\.[a-z\d_](?:[a-z\d_-]*[a-z\d_])?)*$/i;

/** What is wrong with one of these hosts, if anything. */
export function codepitVpnHostProblem(
  hosts: ReadonlyArray<CodepitVpnHost>,
  index: number,
): string | null {
  const host = hosts[index];
  if (host === undefined) return null;
  const isV6 = isIpv6(host.address);
  if (!isV6 && !IPV4.test(host.address)) {
    return host.address === "" ? "Enter an IP address." : `"${host.address}" isn't an IP address.`;
  }
  if (host.names.length === 0) return "Enter a host name.";
  for (const [at, name] of host.names.entries()) {
    if (!HOST_NAME.test(name)) {
      return name.includes("*")
        ? "A hosts file can't hold wildcards. Add each name."
        : `"${name}" isn't a host name.`;
    }
    // Only the first line that has a name counts, so a second one would do nothing.
    const same = (other: string) => other.toLowerCase() === name.toLowerCase();
    const earlier = hosts.slice(0, index).some((other) => {
      return isIpv6(other.address) === isV6 && other.names.some(same);
    });
    if (earlier || host.names.slice(0, at).some(same)) return `"${name}" is already in the list.`;
  }
  return null;
}

/** Reads lines copied from a hosts file; comments and lines without an address are skipped. */
export function parseCodepitVpnHosts(text: string): ReadonlyArray<CodepitVpnHost> {
  return text.split(/\r?\n/).flatMap((line) => {
    const [address = "", ...names] = line.replace(/#.*/, "").trim().split(/\s+/);
    return names.length > 0 && (IPV4.test(address) || isIpv6(address)) ? [{ address, names }] : [];
  });
}

export interface FolderChoice {
  readonly path: string;
}

/** The nearest choice made for an absolute POSIX folder or one above it, if any. */
export function codepitFolderChoice<Choice extends FolderChoice>(
  folders: ReadonlyArray<Choice>,
  folder: string,
): Choice | undefined {
  let at = folder.length > 1 ? folder.replace(/\/+$/, "") : folder;
  while (at !== "") {
    const own = folders.find((entry) => entry.path === at);
    if (own !== undefined) return own;
    at = at === "/" ? "" : at.slice(0, Math.max(at.lastIndexOf("/"), 0)) || "/";
  }
  return undefined;
}
