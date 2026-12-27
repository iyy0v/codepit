import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@codepit/contracts/baseSchemas";
import type { CodepitPlanRun } from "@codepit/contracts/codepit";
import { ProviderInstanceId } from "@codepit/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PlanRunner from "./PlanRunner.ts";

const CHAT = ThreadId.make("chat");

/** Sessions that stay at work until a test ends them, and a plan of two phases on disk. */
const setup = Effect.fn("setup")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "codepit-plan-" });
  const at = (name: string) => path.join(home, name);
  yield* fileSystem.writeFileString(
    at("plan.md"),
    "# Shop\n- Phase 1: [Base](phase-1.md)\n- Phase 2: [Pay](phase-2.md)\n",
  );
  yield* fileSystem.writeFileString(at("phase-1.md"), "# Phase 1\n- [ ] Setup\n");
  yield* fileSystem.writeFileString(at("phase-2.md"), "# Phase 2\n- [ ] Cards\n");

  const sessions = new Map<string, { status: string; prompt: string }>([
    [CHAT, { status: "completed", prompt: "" }],
  ]);
  const order: Array<string> = [];
  const layerFakes = Layer.mergeAll(
    Layer.succeed(ThreadLaunch.ThreadLaunchService, {
      launch: (input: ThreadLaunch.ThreadLaunchInput) =>
        Effect.sync(() => {
          sessions.set(input.threadId!, {
            status: "running",
            prompt: input.initialMessage!.text,
          });
          order.push(input.threadId!);
        }),
    } as unknown as ThreadLaunch.ThreadLaunchService["Service"]),
    Layer.succeed(ThreadManagement.ThreadManagementService, {
      getThreadShell: (threadId: ThreadId) =>
        Effect.sync(() => {
          const session = sessions.get(threadId);
          return session === undefined
            ? null
            : {
                projectId: "project",
                worktreePath: null,
                branch: null,
                deletedAt: null,
                activeRunId: session.status === "running" ? "run" : null,
                status: session.status,
              };
        }),
      interruptThread: (input: { readonly threadId: ThreadId }) =>
        Effect.sync(() => {
          sessions.get(input.threadId)!.status = "interrupted";
        }),
    } as unknown as ThreadManagement.ThreadManagementService["Service"]),
    ServerConfig.layerTest(home, home),
  );
  const runner = yield* Layer.build(PlanRunner.layer.pipe(Layer.provide(layerFakes)));
  const plans = yield* PlanRunner.PlanRunner.pipe(Effect.provideContext(runner));
  const until = (matches: (statuses: string) => boolean) =>
    plans.watch(at("plan.md")).pipe(
      Stream.filter((run) => matches(run.jobs.map((job) => job.status).join(","))),
      Stream.runHead,
      Effect.map((run) => (run._tag === "Some" ? run.value : undefined) as CodepitPlanRun),
    );
  return {
    plans,
    until,
    sessions,
    order,
    tick: (name: string) =>
      Effect.gen(function* () {
        const text = yield* fileSystem.readFileString(at(name));
        yield* fileSystem.writeFileString(at(name), text.replace("[ ]", "[x]"));
      }),
    runAll: {
      planPath: at("plan.md"),
      nodeId: null,
      threadId: CHAT,
      modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "haiku" },
      runtimeMode: "full-access" as const,
      instructions: "Tick as you go.",
    },
  };
});

it.live("runs the next phase once the one before is ticked and its session has ended", () =>
  Effect.gen(function* () {
    const { plans, until, sessions, order, tick, runAll } = yield* setup();
    yield* plans.start(runAll);
    yield* until((statuses) => statuses === "running,queued");
    // Its session ends with the phase half done, so the plan waits.
    sessions.get(order[0]!)!.status = "completed";
    const waiting = yield* until((statuses) => statuses === "attention,queued");
    assert.strictEqual(waiting.jobs[0]!.reason, "unfinished");

    yield* tick("phase-1.md");
    yield* until((statuses) => statuses === "completed,running");
    assert.include(sessions.get(order[1]!)!.prompt, "phase-2.md");
    assert.include(sessions.get(order[1]!)!.prompt, "Finished before it");

    yield* plans.act({ planPath: runAll.planPath, action: "stop" });
    yield* until((statuses) => statuses === "completed,cancelled");
    assert.strictEqual(sessions.get(order[1]!)!.status, "interrupted");
    assert.lengthOf(order, 2);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer))),
);
