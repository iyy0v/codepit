import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

const SKIPPED = /^(node_modules|vendor|dist|build|out|target|coverage|venv|__pycache__|\..*)$/;

/** The `.env` files in a folder and a few levels below it, without examples and templates. */
export const findEnvFiles = Effect.fn("findEnvFiles")(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found: string[] = [];
  let level = [folder];
  for (let depth = 0; depth <= 3 && level.length > 0; depth += 1) {
    const below: string[] = [];
    for (const at of level) {
      const names = yield* fileSystem.readDirectory(at).pipe(Effect.orElseSucceed(() => []));
      for (const name of names) {
        const full = path.join(at, name);
        if (!/^\.env(\.|$)|\.env$/.test(name)) {
          // Reading a file as a folder just finds nothing; most of them have an extension.
          if (!name.includes(".") && !SKIPPED.test(name)) below.push(full);
        } else if (!/example|sample|template|dist$/i.test(name)) found.push(full);
      }
    }
    level = below.slice(0, 500);
  }
  return found.slice(0, 60);
});

/**
 * Gives a new worktree the `.env` files Git leaves out of it. Only files the worktree's own
 * branch ignores, so none of them can end up in a commit.
 */
export const copyEnvFilesToWorktree = Effect.fn("copyEnvFilesToWorktree")(function* (
  cwd: string,
  worktreePath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const { stdout: prefix } = yield* git.execute({
    operation: "copyEnvFilesToWorktree.root",
    cwd,
    args: ["rev-parse", "--show-cdup"],
  });
  const root = path.resolve(cwd, prefix.trim());
  const files = (yield* findEnvFiles(root)).map((file) => path.relative(root, file));
  if (files.length === 0) return;
  const { stdout: ignored } = yield* git.execute({
    operation: "copyEnvFilesToWorktree.ignored",
    cwd: worktreePath,
    args: ["check-ignore", "-z", "--stdin"],
    // `./` keeps a leading colon from reading as pathspec magic.
    stdin: files.map((file) => `./${file}\0`).join(""),
    // 1 means that none is ignored.
    allowNonZeroExit: true,
  });
  for (const file of ignored.split("\0").filter((name) => name !== "")) {
    const target = path.join(worktreePath, file);
    // A branch without the folder has no use for its file.
    if (!(yield* fileSystem.exists(path.dirname(target)))) continue;
    if (yield* fileSystem.exists(target)) continue;
    yield* fileSystem.copyFile(path.join(root, file), target);
  }
});
