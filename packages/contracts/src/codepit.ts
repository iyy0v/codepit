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
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadTokens: Schema.Number,
  cacheWriteTokens: Schema.Number,
  /** Time with agent activity, counting gaps of up to five minutes between messages. */
  activeMs: Schema.Number,
  sessions: Schema.Int,
});
export type CodepitUsageTotals = typeof CodepitUsageTotals.Type;

export const CodepitFolderUsageInput = Schema.Struct({
  folders: Schema.Array(Schema.String).check(Schema.isMaxLength(200)),
  /** Start of the longer window, in epoch milliseconds. */
  sinceMs: Schema.Number,
  /** Start of today in the user's time zone, in epoch milliseconds. */
  dayStartMs: Schema.Number,
});
export type CodepitFolderUsageInput = typeof CodepitFolderUsageInput.Type;

export const CodepitFolderUsage = Schema.Struct({
  folder: Schema.String,
  today: CodepitUsageTotals,
  window: CodepitUsageTotals,
});
export type CodepitFolderUsage = typeof CodepitFolderUsage.Type;

export const CodepitFolderUsageResult = Schema.Struct({
  folders: Schema.Array(CodepitFolderUsage),
});
export type CodepitFolderUsageResult = typeof CodepitFolderUsageResult.Type;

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
