// Codepit: what the Git panel reads and does beyond commit, push and pull requests (web/desktop only).
import * as Schema from "effect/Schema";

import { NonBlankString, TrimmedNonEmptyString } from "./baseSchemas.ts";

const GitSha = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));
/** Never starts with a dash, which Git would read as an option. */
const GitRefName = Schema.String.check(Schema.isPattern(/^[^-\s]\S*$/), Schema.isMaxLength(1024));

/** A command Git stopped halfway, waiting to be continued or aborted. */
export const GitPanelOperation = Schema.Literals(["merge", "rebase", "cherry-pick", "revert"]);
export type GitPanelOperation = typeof GitPanelOperation.Type;

export const GitPanelStash = Schema.Struct({
  sha: Schema.String,
  message: Schema.String,
  branch: Schema.NullOr(Schema.String),
  at: Schema.String,
  /** The commit holding the untracked files, which the stash's own diff leaves out. */
  untrackedSha: Schema.NullOr(Schema.String),
});
export type GitPanelStash = typeof GitPanelStash.Type;

export const GitPanelStateInput = Schema.Struct({ cwd: TrimmedNonEmptyString });
export type GitPanelStateInput = typeof GitPanelStateInput.Type;

export const GitPanelState = Schema.Struct({
  operation: Schema.NullOr(GitPanelOperation),
  /** The branch being rebased: HEAD is detached until the rebase ends. */
  rebasing: Schema.NullOr(Schema.String),
  conflicts: Schema.Array(Schema.String),
  stashes: Schema.Array(GitPanelStash),
});
export type GitPanelState = typeof GitPanelState.Type;

export const GitPanelCommit = Schema.Struct({
  sha: Schema.String,
  parents: Schema.Array(Schema.String),
  subject: Schema.String,
  body: Schema.String,
  author: Schema.String,
  at: Schema.String,
  refs: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      kind: Schema.Literals(["head", "branch", "remote", "tag"]),
    }),
  ),
});
export type GitPanelCommit = typeof GitPanelCommit.Type;

export const GitPanelLogInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  /** `all` covers every local and remote branch and tag. */
  scope: Schema.Literals(["head", "all"]),
  /** Words in a commit's message, or the start of its hash. */
  query: Schema.String.check(Schema.isMaxLength(200)),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
});
export type GitPanelLogInput = typeof GitPanelLogInput.Type;

export const GitPanelLog = Schema.Struct({
  commits: Schema.Array(GitPanelCommit),
  hasMore: Schema.Boolean,
});
export type GitPanelLog = typeof GitPanelLog.Type;

export const GitPanelAction = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("switch_branch"),
    /** A remote branch gets a local one that tracks it. */
    name: GitRefName,
    remote: Schema.Boolean,
    /** Stashes uncommitted changes first, instead of answering `blocked` when they are in the way. */
    stash: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("create_branch"),
    name: GitRefName,
    /** Null starts from the checked-out commit. */
    from: Schema.NullOr(GitRefName),
    switchTo: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("rename_branch"),
    name: GitRefName,
    newName: GitRefName,
  }),
  Schema.Struct({
    kind: Schema.Literal("delete_branch"),
    name: GitRefName,
    force: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("stash"),
    message: Schema.String.check(Schema.isMaxLength(500)),
    includeUntracked: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("stash_apply"),
    sha: GitSha,
    /** Drops the stash once it applied cleanly. */
    drop: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("stash_drop"), sha: GitSha }),
  Schema.Struct({
    kind: Schema.Literal("merge"),
    ref: GitRefName,
    mode: Schema.Literals(["auto", "no-ff", "squash"]),
  }),
  Schema.Struct({ kind: Schema.Literal("rebase"), onto: GitRefName }),
  Schema.Struct({
    kind: Schema.Literal("pull"),
    mode: Schema.Literals(["ff", "merge", "rebase"]),
  }),
  Schema.Struct({ kind: Schema.Literal("fetch") }),
  /** `branch` must still be checked out, so a switch meanwhile cannot redirect the push. */
  Schema.Struct({ kind: Schema.Literal("force_push"), branch: GitRefName }),
  Schema.Struct({ kind: Schema.Literal("cherry_pick"), sha: GitSha }),
  Schema.Struct({ kind: Schema.Literal("revert"), sha: GitSha }),
  /** Keeps the commit's changes staged. `sha` must still be the last commit. */
  Schema.Struct({ kind: Schema.Literal("undo_commit"), sha: GitSha }),
  Schema.Struct({
    kind: Schema.Literal("resolve"),
    paths: Schema.Array(NonBlankString).check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
    /** `edited` takes the file as it is in the working tree. */
    take: Schema.Literals(["ours", "theirs", "edited"]),
  }),
  Schema.Struct({
    kind: Schema.Literals(["continue", "skip", "abort"]),
    operation: GitPanelOperation,
  }),
]);
export type GitPanelAction = typeof GitPanelAction.Type;

export const GitPanelActInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  action: GitPanelAction,
});
export type GitPanelActInput = typeof GitPanelActInput.Type;

export const GitPanelActResult = Schema.Struct({
  /**
   * `nothing` means Git had nothing to do; `conflicts` that files are left to resolve; `reused`
   * that Git resolved them as it remembers and stopped for a review; `blocked` that uncommitted
   * changes would be lost, so nothing happened.
   */
  status: Schema.Literals(["done", "nothing", "conflicts", "reused", "blocked"]),
  /** What to add to the headline, such as a stash that was kept. */
  note: Schema.NullOr(Schema.String),
});
export type GitPanelActResult = typeof GitPanelActResult.Type;
