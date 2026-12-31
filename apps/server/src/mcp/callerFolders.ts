import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ProjectService from "../project/ProjectService.ts";
import { loadCaller, unavailable } from "./threadAccess.ts";

/** Codepit: the folders of the calling thread, its worktree before its project. */
export const callerFolders = Effect.fn("mcp.callerFolders")(function* () {
  const { caller } = yield* loadCaller();
  if (caller === undefined) return yield* unavailable();
  const projects = yield* ProjectService.ProjectService;
  const project = yield* projects.getById(caller.projectId).pipe(Effect.mapError(unavailable));
  return [
    ...(caller.worktreePath === null ? [] : [caller.worktreePath]),
    ...Option.match(project, {
      onNone: () => [],
      onSome: ({ workspaceRoot }) => [workspaceRoot],
    }),
  ];
});
