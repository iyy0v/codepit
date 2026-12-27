import * as NodeOS from "node:os";

import { CodepitHostError } from "@codepit/contracts/codepit";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

const MAX_SESSION_BYTES = 2 * 1024 * 1024;

/** Reads herdr's saved session so the codepit can import its spaces, tabs and agents. */
export const readHerdrSession = Effect.fn("Codepit.readHerdrSession")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const xdgConfigHome = yield* Config.String("XDG_CONFIG_HOME").pipe(
    Config.option,
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const configHome = Option.getOrElse(
    Option.filter(xdgConfigHome, (value) => value.trim() !== ""),
    () => paths.join(NodeOS.homedir(), ".config"),
  );
  const path = paths.join(configHome, "herdr", "session.json");
  const info = yield* fileSystem.stat(path).pipe(Effect.orElseSucceed(() => null));
  if (info === null || info.type !== "File") return { path, content: null };
  if (Number(info.size) > MAX_SESSION_BYTES) {
    return yield* new CodepitHostError({
      operation: "read the herdr session",
      detail: `${path} is larger than ${MAX_SESSION_BYTES} bytes`,
    });
  }
  const content = yield* fileSystem
    .readFileString(path)
    .pipe(
      Effect.mapError(
        (error) =>
          new CodepitHostError({ operation: "read the herdr session", detail: error.message }),
      ),
    );
  return { path, content };
});
