import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  CODEPIT_PROJECT_FILE_NAME,
  type CodepitProjectFile,
} from "@codepit/contracts/codepitProjectFile";
import { CodepitProjectFileFromJson } from "@codepit/shared/codepitProjectFile";

const decodeCodepitProjectFileJson = Schema.decodeEffect(CodepitProjectFileFromJson);

export class CodepitProjectFileLoadError extends Schema.TaggedError<CodepitProjectFileLoadError>()(
  "CodepitProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${CODEPIT_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class CodepitProjectFileLoader extends Context.Service<
  CodepitProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<CodepitProjectFile>>;
  }
>()("codepit/project/CodepitProjectFileLoader") {}

const logCodepitProjectFileLoadError = (error: CodepitProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: CodepitProjectFileLoader["Service"]["load"] = Effect.fn(
    "CodepitProjectFileLoader.load",
  )(function* (workspaceRoot) {
    const filePath = path.join(workspaceRoot, CODEPIT_PROJECT_FILE_NAME);
    const raw = yield* fileSystem.readFileString(filePath).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed(Option.none<string>())
            : logCodepitProjectFileLoadError(
                new CodepitProjectFileLoadError({
                  operation: "read",
                  workspaceRoot,
                  filePath,
                  cause: error,
                }),
              ).pipe(Effect.as(Option.none<string>())),
      }),
    );
    if (Option.isNone(raw)) {
      return Option.none<CodepitProjectFile>();
    }
    return yield* decodeCodepitProjectFileJson(raw.value).pipe(
      Effect.asSome,
      Effect.catchTags({
        SchemaError: (error) =>
          logCodepitProjectFileLoadError(
            new CodepitProjectFileLoadError({
              operation: "decode",
              workspaceRoot,
              filePath,
              cause: error,
            }),
          ).pipe(Effect.as(Option.none<CodepitProjectFile>())),
      }),
    );
  });

  return CodepitProjectFileLoader.of({ load });
});

export const layer = Layer.effect(CodepitProjectFileLoader, make);
