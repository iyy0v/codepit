import type { ThreadId } from "@codepit/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";

/** Codepit: the folder a thread works in, which decides its previews' network; null when unknown. */
export class ThreadFolder extends Context.Reference<
  (threadId: ThreadId) => Effect.Effect<string | null>
>("codepit/preview/ThreadFolder", { defaultValue: () => () => Effect.succeed(null) }) {}

export const layer = Layer.effect(
  ThreadFolder,
  Effect.gen(function* () {
    const threads = yield* ProjectionStore.ProjectionStoreV2;
    const projects = yield* ProjectStore.ProjectStoreV2;
    return Effect.fn("ThreadFolder.read")(
      function* (threadId) {
        const thread = yield* threads.findThread(threadId);
        if (thread === null) return null;
        if (thread.worktreePath !== null) return thread.worktreePath;
        const project = yield* projects.getShell(thread.projectId);
        return Option.isSome(project) ? project.value.workspaceRoot : null;
      },
      Effect.tapError((cause) => Effect.logWarning("Could not read a thread's folder", { cause })),
      Effect.orElseSucceed(() => null),
    );
  }),
);
