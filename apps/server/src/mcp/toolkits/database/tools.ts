import { OrchestratorMcpFailure } from "@codepit/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as Databases from "../../../codepit/Databases.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    Databases.Databases,
  ],
};

const DatabaseReadTool = Tool.make("codepit_database_read", {
  ...shared,
  description:
    "List this project's databases the user lets agents use. The one marked `forThisBranch` is the one the user works with on the current branch: use it unless told otherwise. With `connectionId`: its tables. With `table` too: that table's definition, indexes and size.",
  parameters: Schema.Struct({
    connectionId: Schema.optionalKey(Schema.String),
    table: Schema.optionalKey(
      Schema.String.annotate({ description: "Name, or schema.name. A MongoDB collection too." }),
    ),
  }),
  success: Schema.Struct({
    connections: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          connectionId: Schema.String,
          forThisBranch: Schema.Boolean,
          name: Schema.String,
          engine: Schema.String,
          database: Schema.String,
          label: Schema.String,
          writes: Schema.Literals(["no", "ask the user"]),
        }),
      ),
    ),
    text: Schema.optionalKey(Schema.String),
  }),
})
  .annotate(Tool.Title, "Read databases")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const DatabaseQueryTool = Tool.make("codepit_database_query", {
  ...shared,
  description:
    "Run SQL, a MongoDB shell statement or Redis commands on a database from `codepit_database_read`. Reads run at once. A write waits for the user to allow it: say why in `reason`. On `waiting`, call again with only `requestId`. On `refused`, stop: never reach the database another way.",
  parameters: Schema.Struct({
    connectionId: Schema.optionalKey(Schema.String),
    query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100_000))),
    reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    explain: Schema.optionalKey(
      Schema.Literals(["plan", "analyze"]).annotate({
        description: "Answer the query's plan. `analyze` runs it, then undoes its changes.",
      }),
    ),
    limit: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })).annotate({
        description: "Rows. Default 50.",
      }),
    ),
    requestId: Schema.optionalKey(Schema.String),
  }),
  success: Schema.Struct({
    status: Schema.Literals(["done", "waiting", "refused"]),
    requestId: Schema.optionalKey(Schema.String),
    results: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
})
  .annotate(Tool.Title, "Query a database")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DatabaseToolkit = Toolkit.make(DatabaseReadTool, DatabaseQueryTool);
