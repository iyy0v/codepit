import type { CodepitHostError } from "@codepit/contracts/codepit";
import { type DatabaseConnection, databasesOfFolders } from "@codepit/contracts/codepitDatabase";
import { OrchestratorMcpFailure } from "@codepit/contracts/orchestratorMcp";
import { catalogText } from "@codepit/shared/databaseText";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Databases from "../../../codepit/Databases.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { answerTexts, RESULT, tableText } from "./resultText.ts";
import { DatabaseToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const said = ({ detail }: CodepitHostError) => invalid(detail);

/** The databases of the calling thread's project that the user lets agents use. */
const visible = Effect.fn("mcp.database.visible")(function* () {
  return (yield* visibleHere()).connections;
});

/** The visible databases, and the one the user works with on the caller's branch, first. */
const visibleHere = Effect.fn("mcp.database.visibleHere")(function* () {
  const { caller } = yield* loadCaller();
  if (caller === undefined) return yield* unavailable();
  const projects = yield* ProjectService.ProjectService;
  const project = yield* projects.getById(caller.projectId).pipe(Effect.mapError(unavailable));
  const folders = [
    ...(caller.worktreePath === null ? [] : [caller.worktreePath]),
    ...Option.match(project, {
      onNone: () => [],
      onSome: ({ workspaceRoot }) => [workspaceRoot],
    }),
  ];
  const databases = yield* Databases.Databases;
  const connections = databasesOfFolders(yield* databases.agents.connections, folders);
  const forBranch = yield* databases.agents.forBranch(connections, folders);
  return {
    forBranch,
    connections:
      forBranch === null
        ? connections
        : [
            ...connections.filter(({ id }) => id === forBranch),
            ...connections.filter(({ id }) => id !== forBranch),
          ],
  };
});
const connectionOf = Effect.fn("mcp.database.connection")(function* (id: string) {
  const found = (yield* visible()).find((connection) => connection.id === id);
  return (
    found ??
    (yield* invalid(
      "No such database for this project. `codepit_database_read` without arguments lists them.",
    ))
  );
});

const describe = (
  { agents, id, label, name, target }: DatabaseConnection,
  forBranch: string | null,
) => ({
  connectionId: id,
  forThisBranch: id === forBranch,
  name,
  engine: target.engine,
  database: target.database,
  label,
  writes: agents === "ask" ? ("ask the user" as const) : ("no" as const),
});

const answered = (answer: Databases.AgentAnswer) => {
  switch (answer.kind) {
    case "answer":
      return { status: "done" as const, results: answerTexts(answer.answer) };
    case "waiting":
      return { status: "waiting" as const, requestId: answer.requestId };
    case "refused":
      return { status: "refused" as const };
  }
};

export const layer = McpToolAccess.toLayer(DatabaseToolkit, {
  codepit_database_read: McpToolAccess.readsAsCaller(({ connectionId, table }) =>
    Effect.gen(function* () {
      if (connectionId === undefined) {
        const { connections, forBranch } = yield* visibleHere();
        return { connections: connections.map((each) => describe(each, forBranch)) };
      }
      const { id } = yield* connectionOf(connectionId);
      const { agents } = yield* Databases.Databases;
      const found = yield* agents
        .call({ id, call: { op: "catalog" }, reason: "", mayAsk: false })
        .pipe(Effect.mapError(said));
      if (found.kind !== "answer" || found.answer.op !== "catalog") return yield* unavailable();
      const { catalog } = found.answer;
      if (table === undefined) return { text: catalogText(catalog, RESULT) };
      const relation = catalog.relations.find(
        ({ name, schema }) => table === `${schema}.${name}` || table === name,
      );
      if (relation === undefined) return yield* invalid(`There is no table "${table}".`);
      const about = yield* agents
        .call({
          id,
          call: { op: "table", relation: { schema: relation.schema, name: relation.name } },
          reason: "",
          mayAsk: false,
        })
        .pipe(Effect.mapError(said));
      if (about.kind !== "answer" || about.answer.op !== "table") return yield* unavailable();
      return { text: tableText(about.answer.definition, about.answer.reports) };
    }),
  ),
  codepit_database_query: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { agents } = yield* Databases.Databases;
      const { caller, limits } = yield* loadCaller();
      const owner = caller?.id ?? "";
      if (input.requestId !== undefined) {
        return answered(yield* agents.result(input.requestId, owner).pipe(Effect.mapError(said)));
      }
      if (input.connectionId === undefined || input.query === undefined) {
        return yield* invalid("Give `connectionId` and `query`, or a `requestId`.");
      }
      const { id } = yield* connectionOf(input.connectionId);
      const answer = yield* agents
        .call({
          id,
          owner,
          call: {
            op: "run",
            session: `agent ${owner}`,
            run: `agent ${owner}`,
            text: input.query,
            limit: input.limit ?? 50,
            explain: input.explain ?? null,
          },
          reason: input.reason ?? "",
          // Planning only looks.
          mayAsk: limits.interactionMode !== "plan",
        })
        .pipe(Effect.mapError(said));
      return answered(answer);
    }),
  ),
});
