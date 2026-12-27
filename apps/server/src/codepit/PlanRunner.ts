// Codepit: runs the phases of a plan one after the other, each in a session of its own. A phase is
// over when its session has stopped working and the plan's files say it is done, so a question
// answered or a box ticked by hand moves the plan on as well.
import { CommandId, MessageId, ProjectId, ThreadId } from "@codepit/contracts/baseSchemas";
import {
  CodepitHostError,
  CodepitPlanJob,
  type CodepitPlanRun,
  type CodepitPlanRunActInput,
  type CodepitPlanRunStartInput,
} from "@codepit/contracts/codepit";
import { ModelSelection } from "@codepit/contracts/modelSelection";
import type { OrchestrationV2ThreadShell } from "@codepit/contracts/orchestrationV2";
import { RuntimeMode } from "@codepit/contracts/providerPolicy";
import { writeFileStringAtomically } from "@codepit/shared/atomicWrite";
import {
  buildPlanTree,
  parsePlanDocument,
  type PlanDocument,
  type PlanNode,
  type PlanTree,
} from "@codepit/shared/planDocument";
import { findPlanNode, isSameBranch, phasePrompt, planPhases } from "@codepit/shared/planRun";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

const CHECK_EVERY = "2 seconds";
const MAX_RUNS = 100;
const MAX_JOBS = 200;

/** How a job's session starts, kept so a queued phase starts the same after a restart. */
const JobLaunch = Schema.Struct({
  projectId: ProjectId,
  worktreePath: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  instructions: Schema.String,
});
const StoredJob = Schema.Struct({ ...CodepitPlanJob.fields, launch: JobLaunch });
type StoredJob = typeof StoredJob.Type;
const StoredRun = Schema.Struct({ planPath: Schema.String, jobs: Schema.Array(StoredJob) });
type StoredRun = typeof StoredRun.Type;
const StoredRuns = Schema.fromJsonString(Schema.Array(StoredRun));
const decodeRuns = Schema.decodeEffect(StoredRuns);
const encodeRuns = Schema.encodeEffect(StoredRuns);

type Runs = ReadonlyMap<string, StoredRun>;

const isCurrent = (job: StoredJob) =>
  job.status === "starting" || job.status === "running" || job.status === "attention";
const isActive = (job: StoredJob) => isCurrent(job) || job.status === "queued";

const WORKING: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

const forClient = (planPath: string, run: StoredRun | undefined): CodepitPlanRun => ({
  planPath,
  jobs: (run?.jobs ?? []).map(({ launch: _launch, ...job }) => job),
});

const isHostError = Schema.is(CodepitHostError);
const problem = (operation: string) => (cause: unknown) =>
  isHostError(cause)
    ? cause
    : new CodepitHostError({
        operation,
        detail: cause instanceof Error ? cause.message : String(cause),
      });

export class PlanRunner extends Context.Service<
  PlanRunner,
  {
    readonly watch: (planPath: string) => Stream.Stream<CodepitPlanRun>;
    readonly start: (
      input: CodepitPlanRunStartInput,
    ) => Effect.Effect<CodepitPlanRun, CodepitHostError>;
    readonly act: (
      input: CodepitPlanRunActInput,
    ) => Effect.Effect<CodepitPlanRun, CodepitHostError>;
  }
>()("codepit/codepit/PlanRunner") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const random = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const storePath = path.join(config.stateDir, "codepit-plan-runs.json");

  const stored = yield* fileSystem.readFileString(storePath).pipe(
    Effect.flatMap(decodeRuns),
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => Effect.succeed([]),
    ),
    Effect.catch((error) =>
      Effect.logWarning("Could not read the plan runs", { cause: error }).pipe(Effect.as([])),
    ),
  );
  const runs = yield* SubscriptionRef.make<Runs>(
    new Map(stored.map((run) => [run.planPath, run] as const)),
  );
  const wake = yield* Queue.sliding<void>(1);
  const writes = yield* Semaphore.make(1);

  /** Changes a plan's jobs and saves them: a session is only launched once its job is on disk. */
  const update = (
    planPath: string,
    change: (jobs: ReadonlyArray<StoredJob>) => ReadonlyArray<StoredJob>,
  ) =>
    writes.withPermit(
      Effect.gen(function* () {
        const before = yield* SubscriptionRef.get(runs);
        const jobs = before.get(planPath)?.jobs ?? [];
        const changed = change(jobs);
        if (changed === jobs) return forClient(planPath, before.get(planPath));
        const next = new Map(before);
        next.delete(planPath);
        next.set(planPath, {
          planPath,
          jobs: changed.filter((job, at) => isActive(job) || at >= changed.length - MAX_JOBS),
        });
        for (const [key, run] of next) {
          if (next.size <= MAX_RUNS) break;
          if (!run.jobs.some(isActive)) next.delete(key);
        }
        const contents = yield* encodeRuns([...next.values()]);
        yield* writeFileStringAtomically({ filePath: storePath, contents }).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        );
        yield* SubscriptionRef.set(runs, next);
        return forClient(planPath, next.get(planPath));
      }),
    );
  /** Changes one job, unless it moved on from `from` in the meantime, as when it was stopped. */
  const patchJob = (planPath: string, from: StoredJob, patch: Partial<StoredJob>) =>
    update(planPath, (jobs) => {
      const at = jobs.findIndex((job) => job.id === from.id && job.status === from.status);
      if (at === -1) return jobs;
      return jobs.with(at, { ...jobs[at]!, ...patch });
    });

  const readTree = Effect.fn("PlanRunner.readTree")(function* (planPath: string) {
    const files = new Map<string, PlanDocument | null>();
    // The tree says which files it still needs; each pass reads those.
    while (true) {
      const missing = new Set<string>();
      const built = buildPlanTree(planPath, (file) => {
        if (!files.has(file)) missing.add(file);
        return files.get(file);
      });
      if (missing.size === 0) return built?.tree ?? null;
      yield* Effect.forEach(
        missing,
        (file) =>
          fileSystem.readFileString(file).pipe(
            Effect.map(parsePlanDocument),
            Effect.orElseSucceed(() => null),
            Effect.map((document) => files.set(file, document)),
          ),
        { concurrency: 8, discard: true },
      );
    }
  });
  const readPhase = Effect.fn("PlanRunner.readPhase")(function* (planPath: string, nodeId: string) {
    const tree = yield* readTree(planPath);
    const node = tree === null ? null : findPlanNode(tree, nodeId);
    return tree === null || node === null ? null : { tree, node };
  });

  const interrupt = Effect.fn("PlanRunner.interrupt")(function* (job: StoredJob) {
    if (job.threadId === null) return;
    yield* threads
      .interruptThread({
        projectId: job.launch.projectId,
        threadId: job.threadId,
        commandId: CommandId.make(`plan:interrupt:${yield* random.uuidV4()}`),
        reason: "Its plan run was stopped",
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not stop a plan phase's session", { cause: error }),
        ),
      );
  });

  const launch = Effect.fn("PlanRunner.launch")(function* (
    planPath: string,
    job: StoredJob,
    phase: { readonly tree: PlanTree; readonly node: PlanNode },
  ) {
    const { launch: how } = job;
    // Every id comes from the job's, so a launch asked for again after a crash finds the first one.
    const threadId = ThreadId.make(job.id);
    const starting: StoredJob = { ...job, status: "starting", threadId };
    yield* patchJob(planPath, job, { status: "starting", threadId });
    const launched = yield* launches
      .launch({
        commandId: CommandId.make(`plan:launch:${job.id}`),
        threadId,
        projectId: how.projectId,
        title: phase.node.title,
        titleRenamed: true,
        modelSelection: how.modelSelection,
        runtimeMode: how.runtimeMode,
        interactionMode: "default",
        workspaceStrategy:
          how.worktreePath === null
            ? { type: "root" }
            : {
                type: "existing_worktree",
                worktreePath: how.worktreePath,
                ...(how.branch === null ? {} : { branch: how.branch }),
              },
        initialMessage: {
          messageId: MessageId.make(`plan:message:${job.id}`),
          text: phasePrompt(phase.tree, phase.node, how.instructions),
          attachments: [],
        },
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(Effect.result);
    if (Result.isFailure(launched)) {
      yield* patchJob(planPath, starting, {
        status: "attention",
        reason: "launch-failed",
        detail: launched.failure.message,
      });
      return;
    }
    yield* patchJob(planPath, starting, { status: "running" });
    // Stopped while it was launching: there was no session to stop yet.
    const now = (yield* SubscriptionRef.get(runs)).get(planPath)?.jobs;
    if (!now?.some((other) => other.id === job.id && isCurrent(other))) yield* interrupt(starting);
  });

  const check = Effect.fn("PlanRunner.check")(function* (planPath: string, job: StoredJob) {
    const attention = (reason: NonNullable<StoredJob["reason"]>, detail: string | null = null) =>
      job.status === "attention" && job.reason === reason && job.detail === detail
        ? Effect.void
        : patchJob(planPath, job, { status: "attention", reason, detail });
    const phase = yield* readPhase(planPath, job.nodeId);
    const isDone = phase?.node.status === "completed";
    if (job.threadId === null || job.reason === "launch-failed") {
      if (isDone) yield* patchJob(planPath, job, { status: "completed", reason: null });
      return;
    }
    const shell = yield* threads.getThreadShell(job.threadId);
    if (shell === null || shell.deletedAt !== null) {
      yield* isDone
        ? patchJob(planPath, job, { status: "completed", reason: null, detail: null })
        : attention("closed");
      return;
    }
    if (shell.activeRunId !== null || WORKING.has(shell.status)) {
      if (job.status === "attention") {
        yield* patchJob(planPath, job, { status: "running", reason: null, detail: null });
      }
      return;
    }
    if (isDone) {
      yield* patchJob(planPath, job, { status: "completed", reason: null, detail: null });
      return;
    }
    // A subagent or a command left running wakes the agent again when it ends.
    if ((shell.runningSubagentCount ?? 0) > 0 || (shell.pendingBackgroundTasks?.length ?? 0) > 0)
      return;
    if (shell.status === "failed") yield* attention("failed", shell.lastError ?? null);
    else if (shell.status === "interrupted" || shell.status === "cancelled") {
      yield* attention("stopped");
    } else yield* attention(phase === null ? "plan-changed" : "unfinished");
  });

  const advance = Effect.fn("PlanRunner.advance")(function* (run: StoredRun) {
    const { planPath } = run;
    const current = run.jobs.find(isCurrent);
    if (current !== undefined && current.status !== "starting") {
      yield* check(planPath, current);
      return;
    }
    const next = current ?? run.jobs.find((job) => job.status === "queued");
    if (next === undefined) return;
    const phase = yield* readPhase(planPath, next.nodeId);
    if (phase === null) {
      yield* patchJob(planPath, next, { status: "attention", reason: "plan-changed" });
    } else if (phase.node.status === "completed" && next.status === "queued") {
      yield* patchJob(planPath, next, { status: "completed" });
    } else {
      yield* launch(planPath, next, phase);
    }
  });

  const work = Effect.gen(function* () {
    while (true) {
      const active = [...(yield* SubscriptionRef.get(runs)).values()].filter((run) =>
        run.jobs.some(isActive),
      );
      if (active.length === 0) {
        yield* Queue.take(wake);
        continue;
      }
      yield* Effect.forEach(
        active,
        (run) =>
          advance(run).pipe(
            Effect.catch((error) =>
              Effect.logWarning("Could not move a plan on", {
                planPath: run.planPath,
                cause: error,
              }),
            ),
          ),
        { concurrency: "unbounded", discard: true },
      );
      yield* Queue.take(wake).pipe(Effect.timeoutOption(CHECK_EVERY));
    }
  });
  yield* forkParked(work);

  const start = Effect.fn("PlanRunner.start")(
    function* (input: CodepitPlanRunStartInput) {
      const fail = (detail: string) => new CodepitHostError({ operation: "run the plan", detail });
      if (!path.isAbsolute(input.planPath) || !input.planPath.endsWith(".md")) {
        return yield* fail("The plan has to be a Markdown file.");
      }
      const shell = yield* threads.getThreadShell(input.threadId);
      if (shell === null) return yield* fail("The chat it was started from is gone.");
      const tree = yield* readTree(input.planPath);
      if (tree === null) return yield* fail("The plan's file could not be read.");
      const picked = input.nodeId === null ? null : findPlanNode(tree, input.nodeId);
      if (input.nodeId !== null && picked === null) {
        return yield* fail("This phase is no longer in the plan.");
      }
      const phases = (picked === null ? planPhases(tree) : [picked]).filter(
        (node) => node.status !== "completed",
      );
      const queued = yield* Effect.forEach(phases, (node) =>
        Effect.map(random.uuidV4(), (id): StoredJob => {
          return {
            id,
            nodeId: node.id,
            title: node.title,
            status: "queued",
            threadId: null,
            reason: null,
            detail: null,
            launch: {
              projectId: shell.projectId,
              worktreePath: shell.worktreePath,
              branch: shell.branch,
              modelSelection: input.modelSelection,
              runtimeMode: input.runtimeMode,
              instructions: input.instructions,
            },
          };
        }),
      );
      const run = yield* update(input.planPath, (jobs) => {
        const active = jobs.filter(isActive);
        const added = queued.filter(
          (job) => !active.some((other) => isSameBranch(other.nodeId, job.nodeId)),
        );
        if (added.length === 0) return jobs;
        return [
          ...jobs.filter((job) => !added.some((next) => next.nodeId === job.nodeId)),
          ...added,
        ];
      });
      yield* Queue.offer(wake, undefined);
      return run;
    },
    Effect.mapError(problem("run the plan")),
  );

  const act = Effect.fn("PlanRunner.act")(
    function* (input: CodepitPlanRunActInput) {
      const jobs = (yield* SubscriptionRef.get(runs)).get(input.planPath)?.jobs ?? [];
      const current = jobs.find(isCurrent);
      const again = yield* random.uuidV4();
      const run = yield* update(input.planPath, (before) => {
        if (input.action === "stop") {
          return before.some(isActive)
            ? before.map((job) => (isActive(job) ? { ...job, status: "cancelled" as const } : job))
            : before;
        }
        return before.map((job): StoredJob => {
          if (job.id !== current?.id || job.status !== "attention") return job;
          return input.action === "skip"
            ? { ...job, status: "completed", reason: null, detail: null }
            : { ...job, id: again, status: "queued", threadId: null, reason: null, detail: null };
        });
      });
      if (input.action === "stop" && current?.status === "running") yield* interrupt(current);
      yield* Queue.offer(wake, undefined);
      return run;
    },
    Effect.mapError(problem("change the plan's run")),
  );

  return PlanRunner.of({
    watch: (planPath) =>
      SubscriptionRef.changes(runs).pipe(
        Stream.map((all) => all.get(planPath)),
        Stream.changesWith((left, right) => left === right),
        Stream.map((run) => forClient(planPath, run)),
      ),
    start,
    act,
  });
});

export const layer = Layer.effect(PlanRunner, make);
