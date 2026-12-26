import * as Schema from "effect/Schema";

/** Codepit: host-side reads and actions behind the cockpit (web/desktop only). */

export const CockpitReadHerdrSessionInput = Schema.Struct({});
export type CockpitReadHerdrSessionInput = typeof CockpitReadHerdrSessionInput.Type;

export const CockpitReadHerdrSessionResult = Schema.Struct({
  path: Schema.String,
  /** The session file's text, or null when herdr has none on this host. */
  content: Schema.NullOr(Schema.String),
});
export type CockpitReadHerdrSessionResult = typeof CockpitReadHerdrSessionResult.Type;

export class CockpitHostError extends Schema.TaggedError<CockpitHostError>()("CockpitHostError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Cockpit could not ${this.operation}: ${this.detail}`;
  }
}

export const CockpitDockerContainer = Schema.Struct({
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
export type CockpitDockerContainer = typeof CockpitDockerContainer.Type;

export const CockpitDockerListInput = Schema.Struct({});
export type CockpitDockerListInput = typeof CockpitDockerListInput.Type;

export const CockpitDockerListResult = Schema.Struct({
  /** False when the docker command is missing or its daemon does not answer. */
  available: Schema.Boolean,
  detail: Schema.NullOr(Schema.String),
  containers: Schema.Array(CockpitDockerContainer),
});
export type CockpitDockerListResult = typeof CockpitDockerListResult.Type;

const DockerContainerId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/),
);

export const CockpitDockerAction = Schema.Literals(["start", "stop", "restart"]);
export type CockpitDockerAction = typeof CockpitDockerAction.Type;

export const CockpitDockerActionInput = Schema.Struct({
  id: DockerContainerId,
  action: CockpitDockerAction,
});
export type CockpitDockerActionInput = typeof CockpitDockerActionInput.Type;

export const CockpitDockerActionResult = Schema.Struct({});
export type CockpitDockerActionResult = typeof CockpitDockerActionResult.Type;

export const CockpitDockerLogsInput = Schema.Struct({
  id: DockerContainerId,
  tail: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
});
export type CockpitDockerLogsInput = typeof CockpitDockerLogsInput.Type;

export const CockpitDockerLogsResult = Schema.Struct({ text: Schema.String });
export type CockpitDockerLogsResult = typeof CockpitDockerLogsResult.Type;

export const CockpitListPortsInput = Schema.Struct({});
export type CockpitListPortsInput = typeof CockpitListPortsInput.Type;

export const CockpitListeningPort = Schema.Struct({
  port: Schema.Int,
  address: Schema.String,
  /** Null when the process belongs to another user and the host will not say. */
  pid: Schema.NullOr(Schema.Int),
  command: Schema.NullOr(Schema.String),
  /** The process's working folder, which ties the port to a workspace. */
  cwd: Schema.NullOr(Schema.String),
});
export type CockpitListeningPort = typeof CockpitListeningPort.Type;

export const CockpitListPortsResult = Schema.Struct({
  available: Schema.Boolean,
  detail: Schema.NullOr(Schema.String),
  ports: Schema.Array(CockpitListeningPort),
});
export type CockpitListPortsResult = typeof CockpitListPortsResult.Type;

export const CockpitUsageTotals = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadTokens: Schema.Number,
  cacheWriteTokens: Schema.Number,
  /** Time with agent activity, counting gaps of up to five minutes between messages. */
  activeMs: Schema.Number,
  sessions: Schema.Int,
});
export type CockpitUsageTotals = typeof CockpitUsageTotals.Type;

export const CockpitFolderUsageInput = Schema.Struct({
  folders: Schema.Array(Schema.String).check(Schema.isMaxLength(200)),
  /** Start of the longer window, in epoch milliseconds. */
  sinceMs: Schema.Number,
  /** Start of today in the user's time zone, in epoch milliseconds. */
  dayStartMs: Schema.Number,
});
export type CockpitFolderUsageInput = typeof CockpitFolderUsageInput.Type;

export const CockpitFolderUsage = Schema.Struct({
  folder: Schema.String,
  today: CockpitUsageTotals,
  window: CockpitUsageTotals,
});
export type CockpitFolderUsage = typeof CockpitFolderUsage.Type;

export const CockpitFolderUsageResult = Schema.Struct({
  folders: Schema.Array(CockpitFolderUsage),
});
export type CockpitFolderUsageResult = typeof CockpitFolderUsageResult.Type;
