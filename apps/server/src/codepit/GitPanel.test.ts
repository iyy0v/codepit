import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { GitPanelAction } from "@codepit/contracts/codepitGit";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { copyEnvFilesToWorktree } from "./envFiles.ts";
import {
  gitErrorDetail,
  readGitPanelLog,
  readGitPanelState,
  runGitPanelAction,
} from "./GitPanel.ts";

const layerTest = GitWorkflowService.layerGitOnly.pipe(
  Layer.provide(VcsDriverRegistry.layer),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "codepit-git-panel-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const setup = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const driver = yield* GitVcsDriver.GitVcsDriver;
  const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "codepit-git-panel-repo-" });
  const git = (...args: ReadonlyArray<string>) =>
    driver
      .execute({ operation: "test.git", cwd, args })
      .pipe(Effect.map(({ stdout }) => stdout.trim()));
  const write = (file: string, text: string) =>
    fileSystem.writeFileString(path.join(cwd, file), text);
  const read = (file: string) => fileSystem.readFileString(path.join(cwd, file));
  const commit = (file: string, text: string, message: string) =>
    Effect.gen(function* () {
      yield* write(file, text);
      yield* git("add", file);
      yield* git("commit", "-m", message);
      return yield* git("rev-parse", "HEAD");
    });
  yield* git("init", "-b", "main");
  yield* git("config", "user.email", "test@test.com");
  yield* git("config", "user.name", "Test");
  yield* commit("file", "base\n", "base");
  const act = (action: GitPanelAction) =>
    runGitPanelAction({ cwd, action }, { beforeCheckout: Effect.void });
  /** Leaves `main` and `topic` with different text in the same file, `main` checked out. */
  const diverge = Effect.gen(function* () {
    yield* git("switch", "-c", "topic");
    const topic = yield* commit("file", "topic\n", "topic change");
    yield* git("switch", "main");
    const main = yield* commit("file", "main\n", "main change");
    return { topic, main };
  });
  return { cwd, git, write, read, commit, act, diverge, state: readGitPanelState({ cwd }) };
});

it.layer(layerTest)("GitPanel", (it) => {
  it.effect("applies the chosen stash by hash and drops only that one", () =>
    Effect.gen(function* () {
      const { write, read, act, git, state } = yield* setup;
      yield* write("file", "first\n");
      yield* write("untracked", "new\n");
      yield* act({ kind: "stash", message: "first: one", includeUntracked: true });
      yield* write("file", "second\n");
      yield* act({ kind: "stash", message: "", includeUntracked: false });
      const { stashes } = yield* state;
      assert.deepEqual(
        stashes.map(({ message, branch, untrackedSha }) => [
          message,
          branch,
          untrackedSha !== null,
        ]),
        [
          ["", "main", false],
          ["first: one", "main", true],
        ],
      );
      yield* act({ kind: "stash_apply", sha: stashes[1]!.sha, drop: true });
      assert.equal(yield* read("file"), "first\n");
      assert.equal(yield* read("untracked"), "new\n");
      assert.deepEqual(
        (yield* state).stashes.map(({ sha }) => sha),
        [stashes[0]!.sha],
      );
      assert.equal(
        (yield* act({ kind: "stash", message: "", includeUntracked: true })).status,
        "done",
      );
      assert.equal(
        (yield* act({ kind: "stash", message: "", includeUntracked: true })).status,
        "nothing",
      );
      assert.equal(yield* git("status", "--porcelain"), "");
    }).pipe(Effect.scoped),
  );

  it.effect("stashes changes that are in the way of a switch, only when asked", () =>
    Effect.gen(function* () {
      const { write, read, act, git, diverge, state } = yield* setup;
      yield* diverge;
      yield* write("file", "edited\n");
      const switchTo = (name: string, stash: boolean) =>
        act({ kind: "switch_branch", name, remote: false, stash });
      assert.equal((yield* switchTo("topic", false)).status, "blocked");
      assert.equal(yield* read("file"), "edited\n");
      yield* switchTo("missing", true).pipe(Effect.flip);
      assert.equal(yield* read("file"), "edited\n");
      assert.deepEqual((yield* state).stashes, []);
      assert.equal((yield* switchTo("topic", true)).status, "done");
      assert.equal(yield* git("branch", "--show-current"), "topic");
      assert.equal((yield* state).stashes[0]?.message, "Before switching to topic");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a stash whose changes conflict", () =>
    Effect.gen(function* () {
      const { write, act, commit, state } = yield* setup;
      yield* write("file", "stashed\n");
      yield* act({ kind: "stash", message: "", includeUntracked: false });
      yield* commit("file", "committed\n", "moves on");
      const { stashes } = yield* state;
      const result = yield* act({ kind: "stash_apply", sha: stashes[0]!.sha, drop: true });
      assert.equal(result.status, "conflicts");
      const after = yield* state;
      assert.deepEqual(after.conflicts, ["file"]);
      assert.equal(after.operation, null);
      assert.equal(after.stashes.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect("walks a conflicted merge to its commit, and refuses leftover markers", () =>
    Effect.gen(function* () {
      const { write, act, git, diverge, state } = yield* setup;
      const { topic, main } = yield* diverge;
      assert.equal((yield* act({ kind: "merge", ref: "topic", mode: "auto" })).status, "conflicts");
      assert.equal((yield* state).operation, "merge");
      const refused = yield* act({ kind: "rebase", onto: "topic" }).pipe(Effect.flip);
      assert.include(refused.detail, "merge is in progress");
      const stash = yield* act({ kind: "stash", message: "", includeUntracked: true }).pipe(
        Effect.flip,
      );
      assert.include(stash.detail, "merge is in progress");
      const marked = yield* act({ kind: "resolve", paths: ["file"], take: "edited" }).pipe(
        Effect.flip,
      );
      assert.include(marked.detail, "Conflict markers are still in file");
      yield* write("file", "both\n");
      yield* act({ kind: "resolve", paths: ["file"], take: "edited" });
      yield* act({ kind: "continue", operation: "merge" });
      assert.equal(yield* git("log", "-1", "--format=%P"), `${main} ${topic}`);
      assert.equal((yield* state).operation, null);
      assert.equal((yield* act({ kind: "merge", ref: "topic", mode: "auto" })).status, "nothing");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a resolution Git remembered for review, and the stash it came from", () =>
    Effect.gen(function* () {
      const { write, read, act, git, diverge, state } = yield* setup;
      yield* git("config", "rerere.enabled", "true");
      yield* git("config", "rerere.autoupdate", "true");
      const { topic } = yield* diverge;
      const pick = act({ kind: "cherry_pick", sha: topic });
      assert.equal((yield* pick).status, "conflicts");
      yield* write("file", "both\n");
      yield* act({ kind: "resolve", paths: ["file"], take: "edited" });
      yield* act({ kind: "continue", operation: "cherry-pick" });
      yield* git("reset", "--hard", "HEAD~1");

      assert.equal((yield* pick).status, "reused");
      const during = yield* state;
      assert.deepEqual([during.operation, during.conflicts], ["cherry-pick", []]);
      assert.equal(yield* read("file"), "both\n");
      yield* act({ kind: "abort", operation: "cherry-pick" });

      yield* git("switch", "--detach", "main~1");
      yield* write("file", "topic\n");
      yield* act({ kind: "stash", message: "", includeUntracked: false });
      yield* git("switch", "main");
      const { stashes } = yield* state;
      const popped = yield* act({ kind: "stash_apply", sha: stashes[0]!.sha, drop: true });
      assert.equal(popped.status, "reused");
      assert.equal((yield* state).stashes.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect("rebases with uncommitted changes, and takes one side of a conflict", () =>
    Effect.gen(function* () {
      const { write, read, act, git, diverge, commit, state } = yield* setup;
      yield* diverge;
      yield* commit("other", "one\n", "other");
      yield* write("other", "edited\n");
      assert.equal((yield* act({ kind: "rebase", onto: "topic" })).status, "conflicts");
      const during = yield* state;
      assert.equal(during.operation, "rebase");
      assert.equal(during.rebasing, "main");
      yield* act({ kind: "resolve", paths: ["file"], take: "theirs" });
      yield* act({ kind: "continue", operation: "rebase" });
      assert.equal(yield* read("file"), "main\n");
      assert.equal(yield* read("other"), "edited\n");
      assert.equal(yield* git("log", "--format=%s"), "other\nmain change\ntopic change\nbase");
    }).pipe(Effect.scoped),
  );

  it.effect("takes a side that deleted the file", () =>
    Effect.gen(function* () {
      const { act, git, commit, state } = yield* setup;
      yield* git("switch", "-c", "topic");
      yield* git("rm", "file");
      yield* git("commit", "-m", "delete");
      yield* git("switch", "main");
      yield* commit("file", "changed\n", "change");
      yield* act({ kind: "merge", ref: "topic", mode: "auto" });
      yield* act({ kind: "resolve", paths: ["file"], take: "theirs" });
      assert.deepEqual((yield* state).conflicts, []);
      assert.equal(yield* git("ls-files"), "");
    }).pipe(Effect.scoped),
  );

  it.effect("cherry-picks and reverts, and leaves nothing behind for a change already there", () =>
    Effect.gen(function* () {
      const { read, act, git, commit, state } = yield* setup;
      yield* git("switch", "-c", "topic");
      const sha = yield* commit("added", "text\n", "add");
      yield* git("switch", "main");
      assert.equal((yield* act({ kind: "cherry_pick", sha })).status, "done");
      assert.equal(yield* read("added"), "text\n");
      assert.equal((yield* act({ kind: "cherry_pick", sha })).status, "nothing");
      assert.equal((yield* state).operation, null);
      assert.equal((yield* act({ kind: "revert", sha })).status, "done");
      assert.equal((yield* act({ kind: "revert", sha })).status, "nothing");
      assert.equal((yield* state).operation, null);
    }).pipe(Effect.scoped),
  );

  it.effect("undoes only the last commit, keeping its changes", () =>
    Effect.gen(function* () {
      const { act, git, commit } = yield* setup;
      const first = yield* git("rev-parse", "HEAD");
      const sha = yield* commit("file", "two\n", "two");
      const refused = yield* act({ kind: "undo_commit", sha: first }).pipe(Effect.flip);
      assert.include(refused.detail, "no longer the last commit");
      yield* act({ kind: "undo_commit", sha });
      assert.equal(yield* git("rev-parse", "HEAD"), first);
      assert.equal(yield* git("diff", "--cached", "--name-only"), "file");
    }).pipe(Effect.scoped),
  );

  it.effect("force pushes its own rewrite but never over commits it has not seen", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const { act, git, commit } = yield* setup;
      const remote = yield* fileSystem.makeTempDirectoryScoped({ prefix: "codepit-git-remote-" });
      yield* git("init", "--bare", remote);
      yield* git("remote", "add", "origin", remote);
      const first = yield* git("rev-parse", "HEAD");
      yield* git("push", "-u", "origin", "main");
      yield* git("commit", "--amend", "-m", "rewritten");
      yield* act({ kind: "force_push", branch: "main" });
      assert.equal(
        yield* git("ls-remote", "origin", "refs/heads/main"),
        `${yield* git("rev-parse", "HEAD")}\trefs/heads/main`,
      );
      yield* git("--git-dir", remote, "update-ref", "refs/heads/main", first);
      yield* commit("file", "more\n", "more");
      yield* act({ kind: "force_push", branch: "main" }).pipe(Effect.flip);
      assert.equal(
        yield* git("ls-remote", "origin", "refs/heads/main"),
        `${first}\trefs/heads/main`,
      );
    }).pipe(Effect.scoped),
  );

  it.effect("reads the history by page, words and hash", () =>
    Effect.gen(function* () {
      const { cwd, git, commit } = yield* setup;
      yield* git("tag", "v1");
      const sha = yield* commit("file", "two\n", "Fix [it]\n\nWhy it broke.");
      const log = (query: string, limit = 10) =>
        readGitPanelLog({ cwd, scope: "head", query, limit });
      const page = yield* log("", 1);
      assert.isTrue(page.hasMore);
      assert.deepInclude(page.commits[0], {
        sha,
        subject: "Fix [it]",
        body: "Why it broke.",
        author: "Test",
        refs: [{ name: "main", kind: "head" }],
      });
      const all = yield* log("");
      assert.isFalse(all.hasMore);
      assert.deepEqual(all.commits[1]?.refs, [{ name: "v1", kind: "tag" }]);
      assert.deepEqual(
        (yield* log("fix [IT]")).commits.map((commit) => commit.sha),
        [sha],
      );
      assert.deepEqual(
        (yield* log(sha.slice(0, 7))).commits.map((commit) => commit.sha),
        [sha],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("gives a new branch folder only the .env files its branch ignores", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { commit, cwd, git, write } = yield* setup;
      yield* git("branch", "ignores-nothing");
      yield* fileSystem.makeDirectory(path.join(cwd, "api"));
      yield* commit(".gitignore", ".env\n", "ignore");
      yield* commit("api/file", "text\n", "api");
      yield* write(".env", "SECRET=1");
      yield* write("api/.env", "SECRET=2");
      const copiedTo = Effect.fnUntraced(function* (...ref: ReadonlyArray<string>) {
        const folder = yield* fileSystem.makeTempDirectoryScoped();
        const worktree = path.join(folder, "worktree");
        yield* git("worktree", "add", worktree, ...ref);
        yield* copyEnvFilesToWorktree(cwd, worktree);
        return yield* Effect.filter([".env", "api/.env"], (file) =>
          fileSystem.exists(path.join(worktree, file)),
        );
      });
      assert.deepStrictEqual(yield* copiedTo("-b", "topic"), [".env", "api/.env"]);
      assert.deepStrictEqual(yield* copiedTo("ignores-nothing"), []);
    }).pipe(Effect.scoped),
  );
});

it("shows Git's reason without hints or a password", () => {
  assert.equal(
    gitErrorDetail(
      "From x\nfatal: unable to access 'https://me:secret@host/r.git/': no\nhint: try again\n",
    ),
    "unable to access 'https://host/r.git/': no",
  );
});
