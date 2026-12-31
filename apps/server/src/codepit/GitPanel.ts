import { CodepitHostError } from "@codepit/contracts/codepit";
import type {
  GitPanelActInput,
  GitPanelAction,
  GitPanelActResult,
  GitPanelCommit,
  GitPanelLogInput,
  GitPanelOperation,
  GitPanelStash,
} from "@codepit/contracts/codepitGit";
import type { GitCommandError } from "@codepit/contracts/git";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { withGitCheckoutLease } from "../workspace/workspaceLease.ts";

const COMMIT_BODY_MAX_CHARS = 4_000;
const ERROR_DETAIL_MAX_CHARS = 600;
const LOG_MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

const GIT_ENV = {
  // English output, which the results below are read from.
  LANGUAGE: "C",
  GIT_TERMINAL_PROMPT: "0",
  // Git's own no-op editor: nobody could answer a real one here.
  GIT_EDITOR: ":",
  GIT_SEQUENCE_EDITOR: ":",
};

/** Git's own explanation, without its advice, progress and any password in a remote's URL. */
export function gitErrorDetail(output: string): string {
  const lines = output
    .split(/[\r\n]+/)
    .map((line) => line.trimEnd())
    .filter((line) => line !== "" && !/^(?:hint:|Aborting$|Auto-merging )/.test(line));
  const reason = lines.findIndex((line) => /^(?:error|fatal): /.test(line));
  return (reason < 0 ? lines.slice(-8) : lines.slice(reason))
    .map((line) => line.replace(/^(?:error|fatal): /, ""))
    .join("\n")
    .replace(/:\/\/[^/\s@]+@/g, "://")
    .slice(0, ERROR_DETAIL_MAX_CHARS);
}

const refuse = (operation: string, detail: string) => new CodepitHostError({ operation, detail });

const run = Effect.fn("GitPanel.run")(function* (
  operation: string,
  cwd: string,
  args: ReadonlyArray<string>,
  options: Pick<
    GitVcsDriver.ExecuteGitInput,
    "timeoutMs" | "maxOutputBytes" | "pushes" | "writesSharedConfig"
  > = {},
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  return yield* git
    .execute({
      operation: "GitPanel.run",
      cwd,
      args,
      env: GIT_ENV,
      allowNonZeroExit: true,
      ...options,
    })
    .pipe(
      Effect.map(({ exitCode, stdout, stderr }) => ({
        ok: exitCode === 0,
        stdout,
        output: `${stderr}\n${stdout}`,
      })),
      Effect.mapError((error) => refuse(operation, error.detail)),
    );
});

const runOrFail = Effect.fn("GitPanel.runOrFail")(function* (...input: Parameters<typeof run>) {
  const result = yield* run(...input);
  if (!result.ok) return yield* refuse(input[0], gitErrorDetail(result.output));
  return result;
});

const splitNul = (text: string) => text.split("\0").filter((part) => part !== "");

const readConflicts = Effect.fn("GitPanel.readConflicts")(function* (cwd: string) {
  const { stdout } = yield* runOrFail("read the conflicts", cwd, [
    "diff",
    "--no-relative",
    "--name-only",
    "--diff-filter=U",
    "-z",
  ]);
  return splitNul(stdout);
});

const OPERATION_MARKERS = [
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
] as const satisfies ReadonlyArray<readonly [string, GitPanelOperation]>;

const readOperation = Effect.fn("GitPanel.readOperation")(function* (cwd: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stdout } = yield* runOrFail("read the repository", cwd, [
    "rev-parse",
    ...OPERATION_MARKERS.flatMap(([marker]) => ["--git-path", marker]),
  ]);
  const files = stdout.split(/\r?\n/).map((file) => path.resolve(cwd, file));
  for (const [index, [, operation]] of OPERATION_MARKERS.entries()) {
    const file = files[index];
    if (file === undefined) continue;
    if (!(yield* fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false)))) continue;
    const head =
      operation === "rebase"
        ? yield* fileSystem
            .readFileString(path.join(file, "head-name"))
            .pipe(Effect.orElseSucceed(() => ""))
        : "";
    const rebasing = head.trim().replace(/^refs\/heads\//, "");
    return { operation, rebasing: rebasing === "" ? null : rebasing };
  }
  return { operation: null, rebasing: null };
});

function parseStashes(stdout: string): ReadonlyArray<GitPanelStash> {
  const fields = stdout.split("\0");
  const stashes: GitPanelStash[] = [];
  for (let at = 0; at + 4 <= fields.length; at += 4) {
    const [sha = "", parents = "", date = "", subject = ""] = fields.slice(at, at + 4);
    const named = /^(WIP on|On) (\(no branch\)|[^:]+): (.*)$/s.exec(subject);
    stashes.push({
      sha,
      // An unnamed stash repeats the commit it was made on, which says nothing about it.
      message: named === null ? subject : named[1] === "On" ? (named[3] ?? "") : "",
      branch: named === null || named[2] === "(no branch)" ? null : (named[2] ?? null),
      at: date,
      untrackedSha: parents.split(" ")[2] ?? null,
    });
  }
  return stashes;
}

export const readGitPanelState = Effect.fn("GitPanel.readState")(function* (input: {
  readonly cwd: string;
}) {
  const [operation, conflicts, stashes] = yield* Effect.all(
    [
      readOperation(input.cwd),
      readConflicts(input.cwd),
      runOrFail("read the stashes", input.cwd, [
        "stash",
        "list",
        "--no-show-signature",
        "-z",
        "--format=%H%x00%P%x00%aI%x00%gs",
      ]),
    ],
    { concurrency: "unbounded" },
  );
  return { ...operation, conflicts, stashes: parseStashes(stashes.stdout) };
});

function parseRefs(decoration: string): GitPanelCommit["refs"] {
  return decoration.split(", ").flatMap((entry): Array<GitPanelCommit["refs"][number]> => {
    const head = entry.startsWith("HEAD -> ");
    const ref = entry.replace(/^(?:HEAD -> |tag: )/, "");
    if (ref === "HEAD") return [{ name: "HEAD", kind: "head" }];
    if (ref.startsWith("refs/heads/")) {
      return [{ name: ref.slice("refs/heads/".length), kind: head ? "head" : "branch" }];
    }
    if (ref.startsWith("refs/tags/"))
      return [{ name: ref.slice("refs/tags/".length), kind: "tag" }];
    if (ref.startsWith("refs/remotes/") && !ref.endsWith("/HEAD")) {
      return [{ name: ref.slice("refs/remotes/".length), kind: "remote" }];
    }
    return [];
  });
}

const LOG_FORMAT = "--format=%H%x00%P%x00%aN%x00%aI%x00%D%x00%s%x00%b";
const LOG_FIELDS = 7;

function parseLog(stdout: string): ReadonlyArray<GitPanelCommit> {
  const fields = stdout.split("\0");
  const commits: GitPanelCommit[] = [];
  for (let at = 0; at + LOG_FIELDS <= fields.length; at += LOG_FIELDS) {
    const [sha = "", parents = "", author = "", date = "", refs = "", subject = "", body = ""] =
      fields.slice(at, at + LOG_FIELDS);
    commits.push({
      sha,
      parents: parents.split(" ").filter((parent) => parent !== ""),
      subject,
      body: body.trim().slice(0, COMMIT_BODY_MAX_CHARS),
      author,
      at: date,
      refs: parseRefs(refs),
    });
  }
  return commits;
}

export const readGitPanelLog = Effect.fn("GitPanel.readLog")(function* (input: GitPanelLogInput) {
  const read = (selection: ReadonlyArray<string>) =>
    run(
      "read the history",
      input.cwd,
      ["log", "--no-show-signature", "--decorate=full", "-z", LOG_FORMAT, ...selection, "--"],
      { maxOutputBytes: LOG_MAX_OUTPUT_BYTES },
    );
  const query = input.query.trim();
  if (/^[0-9a-f]{4,64}$/i.test(query)) {
    const found = yield* read(["--no-walk", `${query}^{commit}`]);
    if (found.ok) return { commits: parseLog(found.stdout), hasMore: false };
  }
  const head = yield* run("read the history", input.cwd, ["rev-parse", "--verify", "-q", "HEAD"]);
  // A repository without a commit yet has no history, which `git log` calls an error.
  if (!head.ok) return { commits: [], hasMore: false };
  const result = yield* read([
    `--max-count=${input.limit + 1}`,
    ...(query === "" ? [] : ["--regexp-ignore-case", "--fixed-strings", `--grep=${query}`]),
    ...(input.scope === "all" ? ["--branches", "--remotes", "--tags"] : []),
    "HEAD",
  ]);
  if (!result.ok) return yield* refuse("read the history", gitErrorDetail(result.output));
  const commits = parseLog(result.stdout);
  return { commits: commits.slice(0, input.limit), hasMore: commits.length > input.limit };
});

/** Which actions move HEAD or change files, so no agent may be working in the checkout. */
function movesCheckout(action: GitPanelAction): boolean {
  switch (action.kind) {
    case "create_branch":
      return action.switchTo;
    case "rename_branch":
    case "delete_branch":
    case "stash_drop":
    case "fetch":
    case "force_push":
      return false;
    default:
      return true;
  }
}

const DESCRIPTIONS: Record<GitPanelAction["kind"], string> = {
  switch_branch: "switch branches",
  create_branch: "create the branch",
  rename_branch: "rename the branch",
  delete_branch: "delete the branch",
  stash: "stash the changes",
  stash_apply: "apply the stash",
  stash_drop: "drop the stash",
  merge: "merge",
  rebase: "rebase",
  pull: "pull",
  fetch: "fetch",
  force_push: "force push",
  cherry_pick: "cherry-pick the commit",
  revert: "revert the commit",
  undo_commit: "undo the commit",
  resolve: "resolve the conflicts",
  continue: "continue",
  skip: "skip the commit",
  abort: "abort",
};

const DONE: GitPanelActResult = { status: "done", note: null };
const NOTHING: GitPanelActResult = { status: "nothing", note: null };
const NOTHING_TO_STASH = /No local changes to save/;
const KEPT_STASH = "Your uncommitted changes did not fit back in. They are kept in the stash list.";
const UP_TO_DATE = /^(?:Already up to date|Current branch .+ is up to date)/m;
const CONFLICT_REPORT = /^CONFLICT \(/m;
const CONFLICTED_AUTOSTASH = /autostash resulted in conflicts/i;

const inTree = (file: string) => `:(top,literal)${file}`;

const act = Effect.fn("GitPanel.act")(function* (cwd: string, action: GitPanelAction) {
  const operation = DESCRIPTIONS[action.kind];
  const git = (args: ReadonlyArray<string>, options?: Parameters<typeof run>[3]) =>
    run(operation, cwd, args, { timeoutMs: null, ...options });
  const gitOrFail = (args: ReadonlyArray<string>, options?: Parameters<typeof run>[3]) =>
    runOrFail(operation, cwd, args, { timeoutMs: null, ...options });
  const headBranch = run(operation, cwd, ["symbolic-ref", "--short", "-q", "HEAD"]).pipe(
    Effect.map(({ stdout }) => stdout.trim()),
  );
  const assertNothingInProgress = readOperation(cwd).pipe(
    Effect.flatMap((current) =>
      current.operation === null
        ? Effect.void
        : refuse(operation, `A ${current.operation} is in progress. Finish or abort it first.`),
    ),
  );
  // Git exits with an error both for conflicts, which it left for the user, and for real failures.
  const settle = Effect.fnUntraced(function* (result: Effect.Success<ReturnType<typeof run>>) {
    const conflicts = yield* readConflicts(cwd);
    const note = CONFLICTED_AUTOSTASH.test(result.output) ? KEPT_STASH : null;
    if (conflicts.length > 0) return { status: "conflicts", note } satisfies GitPanelActResult;
    // With rerere.autoupdate Git stages the resolution it remembers, yet still stops for a review.
    if (!result.ok && CONFLICT_REPORT.test(result.output)) {
      return { status: "reused", note } satisfies GitPanelActResult;
    }
    if (!result.ok) return yield* refuse(operation, gitErrorDetail(result.output));
    return { ...(UP_TO_DATE.test(result.output) ? NOTHING : DONE), note };
  });
  const stashAt = Effect.fnUntraced(function* (sha: string) {
    const { stdout } = yield* gitOrFail(["stash", "list", "--no-show-signature", "--format=%H"]);
    const index = stdout.split(/\r?\n/).indexOf(sha);
    if (index < 0) return yield* refuse(operation, "That stash no longer exists.");
    return `stash@{${index}}`;
  });

  switch (action.kind) {
    case "switch_branch": {
      yield* assertNothingInProgress;
      let stashed: string | null = null;
      if (action.stash) {
        const message = `Before switching to ${action.name}`;
        const { output } = yield* gitOrFail([
          "stash",
          "push",
          "--include-untracked",
          "--message",
          message,
        ]);
        if (!NOTHING_TO_STASH.test(output)) {
          stashed = (yield* gitOrFail(["rev-parse", "refs/stash"])).stdout.trim();
        }
      }
      const result = yield* git(["switch", ...(action.remote ? ["--track"] : []), action.name]);
      if (result.ok) {
        return stashed === null ? DONE : { ...DONE, note: "Your changes are in the stash list." };
      }
      if (stashed !== null) {
        yield* gitOrFail(["stash", "apply", stashed]);
        yield* gitOrFail(["stash", "drop", yield* stashAt(stashed)]);
      }
      if (/would be overwritten by checkout/.test(result.output)) {
        return { status: "blocked", note: null } satisfies GitPanelActResult;
      }
      return yield* refuse(operation, gitErrorDetail(result.output));
    }
    case "create_branch": {
      yield* gitOrFail(["check-ref-format", "--branch", action.name]);
      const start = action.from === null ? [] : [action.from];
      yield* gitOrFail(
        action.switchTo
          ? ["switch", "--no-track", "-c", action.name, ...start]
          : ["branch", "--no-track", action.name, ...start],
        { writesSharedConfig: true },
      );
      return DONE;
    }
    case "rename_branch":
      yield* gitOrFail(["check-ref-format", "--branch", action.newName]);
      yield* gitOrFail(["branch", "-m", action.name, action.newName], { writesSharedConfig: true });
      return DONE;
    case "delete_branch":
      yield* gitOrFail(["branch", action.force ? "-D" : "-d", action.name], {
        writesSharedConfig: true,
      });
      return DONE;
    case "stash": {
      // Stashing resets the checkout, which would silently end a merge.
      yield* assertNothingInProgress;
      const message = action.message.trim();
      const { output } = yield* gitOrFail([
        "stash",
        "push",
        ...(action.includeUntracked ? ["--include-untracked"] : []),
        ...(message === "" ? [] : ["--message", message]),
      ]);
      return NOTHING_TO_STASH.test(output) ? NOTHING : DONE;
    }
    case "stash_apply": {
      yield* stashAt(action.sha);
      // By hash, not position: another worktree can add a stash and shift the list.
      const applied = yield* settle(yield* git(["stash", "apply", action.sha]));
      if (applied.status === "conflicts" || applied.status === "reused") {
        return { ...applied, note: "The stash is kept until you drop it." };
      }
      if (action.drop) yield* gitOrFail(["stash", "drop", yield* stashAt(action.sha)]);
      return DONE;
    }
    case "stash_drop":
      yield* gitOrFail(["stash", "drop", yield* stashAt(action.sha)]);
      return DONE;
    case "merge": {
      yield* assertNothingInProgress;
      const mode = { auto: "--ff", "no-ff": "--no-ff", squash: "--squash" }[action.mode];
      return yield* settle(yield* git(["merge", "--no-edit", mode, action.ref]));
    }
    case "rebase":
      yield* assertNothingInProgress;
      return yield* settle(yield* git(["rebase", "--autostash", action.onto]));
    case "pull": {
      yield* assertNothingInProgress;
      if (action.mode === "ff") {
        const driver = yield* GitVcsDriver.GitVcsDriver;
        const pulled = yield* driver
          .pullCurrentBranch(cwd)
          .pipe(Effect.mapError((error) => refuse(operation, error.detail)));
        return pulled.status === "pulled" ? DONE : NOTHING;
      }
      return yield* settle(
        yield* git(
          action.mode === "rebase"
            ? ["pull", "--rebase", "--autostash"]
            : ["pull", "--no-rebase", "--no-edit", "--ff"],
        ),
      );
    }
    case "fetch":
      yield* gitOrFail(["fetch", "--all"]);
      return DONE;
    case "force_push": {
      if ((yield* headBranch) !== action.branch) {
        return yield* refuse(operation, `${action.branch} is no longer checked out.`);
      }
      const { stdout } = yield* gitOrFail([
        "for-each-ref",
        "--format=%(push:remotename)%00%(push:remoteref)%00%(upstream:remotename)%00%(upstream:remoteref)",
        `refs/heads/${action.branch}`,
      ]);
      const [pushRemote, pushRef, upstreamRemote, upstreamRef] = stdout.trimEnd().split("\0");
      const [remote, ref] =
        pushRemote && pushRef ? [pushRemote, pushRef] : [upstreamRemote, upstreamRef];
      if (!remote || !ref || remote === ".") {
        return yield* refuse(operation, `${action.branch} is not on a remote yet. Push it first.`);
      }
      // The lease refuses to drop commits someone else pushed and this checkout never saw.
      yield* gitOrFail(
        [
          "push",
          "--force-with-lease",
          "--force-if-includes",
          remote,
          `refs/heads/${action.branch}:${ref}`,
        ],
        { pushes: true },
      );
      return DONE;
    }
    case "cherry_pick":
    case "revert": {
      yield* assertNothingInProgress;
      const command = action.kind === "revert" ? "revert" : "cherry-pick";
      const { stdout } = yield* gitOrFail(["rev-list", "--parents", "--max-count=1", action.sha]);
      const isMerge = stdout.trim().split(" ").length > 2;
      const result = yield* git([
        command,
        ...(command === "revert" ? ["--no-edit"] : []),
        ...(isMerge ? ["--mainline", "1"] : []),
        action.sha,
      ]);
      if (
        result.ok ||
        CONFLICT_REPORT.test(result.output) ||
        (yield* readConflicts(cwd)).length > 0
      ) {
        return yield* settle(result);
      }
      // Git can stop here for a change the branch already has, with nothing for the user to resolve.
      if ((yield* readOperation(cwd)).operation !== null) yield* git([command, "--abort"]);
      if (/is now empty|nothing to commit/i.test(result.output)) return NOTHING;
      return yield* refuse(operation, gitErrorDetail(result.output));
    }
    case "undo_commit": {
      yield* assertNothingInProgress;
      const { stdout } = yield* gitOrFail(["rev-list", "--parents", "--max-count=1", "HEAD"]);
      const [head, ...parents] = stdout.trim().split(" ");
      if (head !== action.sha) {
        return yield* refuse(operation, "It is no longer the last commit on this branch.");
      }
      const [parent] = parents;
      if (parent === undefined || parents.length > 1) {
        return yield* refuse(operation, "Only a commit with one parent can be undone.");
      }
      yield* gitOrFail(["reset", "--soft", parent]);
      return DONE;
    }
    case "resolve": {
      const unresolved = new Set(yield* readConflicts(cwd));
      const paths = action.paths.filter((path) => unresolved.has(path));
      if (paths.length === 0) return NOTHING;
      if (action.take === "edited") {
        const { stdout } = yield* git([
          "-c",
          "core.quotePath=false",
          "diff",
          "--no-relative",
          "--check",
          "--",
          ...paths.map(inTree),
        ]);
        const marked = new Set(
          stdout.split(/\r?\n/).flatMap((line) => {
            const file = /^(.+):\d+: leftover conflict marker$/.exec(line)?.[1];
            return file === undefined ? [] : [file];
          }),
        );
        if (marked.size > 0) {
          return yield* refuse(
            operation,
            `Conflict markers are still in ${[...marked].slice(0, 5).join(", ")}.`,
          );
        }
        yield* gitOrFail(["add", "--all", "--", ...paths.map(inTree)]);
        return DONE;
      }
      const stage = action.take === "ours" ? "2" : "3";
      const { stdout } = yield* gitOrFail([
        "ls-files",
        "--unmerged",
        "--full-name",
        "-z",
        "--",
        ...paths.map(inTree),
      ]);
      const present = new Set(
        splitNul(stdout).flatMap((line) => {
          const entry = /^\d+ [0-9a-f]+ (\d)\t(.+)$/s.exec(line);
          return entry?.[1] === stage && entry[2] !== undefined ? [entry[2]] : [];
        }),
      );
      const kept = paths.filter((path) => present.has(path));
      const deleted = paths.filter((path) => !present.has(path));
      if (kept.length > 0) {
        yield* gitOrFail(["checkout", `--${action.take}`, "--", ...kept.map(inTree)]);
        yield* gitOrFail(["add", "--", ...kept.map(inTree)]);
      }
      // That side deleted the file.
      if (deleted.length > 0) {
        yield* gitOrFail(["rm", "--quiet", "--force", "--", ...deleted.map(inTree)]);
      }
      return DONE;
    }
    case "continue":
    case "skip":
    case "abort": {
      const current = yield* readOperation(cwd);
      if (current.operation !== action.operation) {
        return yield* refuse(operation, `The ${action.operation} is no longer in progress.`);
      }
      return yield* settle(yield* git([action.operation, `--${action.kind}`]));
    }
  }
});

export const runGitPanelAction = Effect.fn("GitPanel.runAction")(function* (
  input: GitPanelActInput,
  options: {
    /** Runs under the checkout's lease, before an action that moves HEAD or changes files. */
    readonly beforeCheckout: Effect.Effect<void, GitCommandError>;
  },
) {
  const { action, cwd } = input;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const operation = DESCRIPTIONS[action.kind];
  // A failed command may still have moved something.
  const forgetRefs = git.invalidateRefs(cwd);
  if (!movesCheckout(action)) return yield* act(cwd, action).pipe(Effect.ensuring(forgetRefs));

  const workflow = yield* GitWorkflowService.GitWorkflowService;
  const fileSystem = yield* FileSystem.FileSystem;
  const root = yield* workflow
    .repositoryRoot(cwd)
    .pipe(Effect.mapError((error) => refuse(operation, error.message)));
  if (root === null) return yield* refuse(operation, "This folder is not a Git repository.");
  const checkout = yield* fileSystem.realPath(root).pipe(Effect.orElseSucceed(() => root));
  return yield* withGitCheckoutLease(
    checkout,
    options.beforeCheckout.pipe(
      Effect.mapError((error) => refuse(operation, error.detail)),
      Effect.andThen(act(cwd, action)),
      Effect.ensuring(forgetRefs),
    ),
  );
});
