import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { AuthSourceControlWriteScope } from "@codepit/contracts/auth";
import type {
  GitPanelAction,
  GitPanelActResult,
  GitPanelState,
} from "@codepit/contracts/codepitGit";
import type { VcsStatusResult } from "@codepit/contracts/git";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@codepit/client-runtime/state/runtime";
import {
  revisionedQuery,
  workingTreeStatusRevision,
} from "@codepit/client-runtime/state/revisionedQuery";
import { useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { codepitGitAct, codepitGitState } from "../codepitRpc";

const FAILED: Record<GitPanelAction["kind"], string> = {
  switch_branch: "Could not switch branches",
  create_branch: "Could not create the branch",
  rename_branch: "Could not rename the branch",
  delete_branch: "Could not delete the branch",
  stash: "Could not stash the changes",
  stash_apply: "Could not apply the stash",
  stash_drop: "Could not drop the stash",
  merge: "Could not merge",
  rebase: "Could not rebase",
  pull: "Could not pull",
  fetch: "Could not fetch",
  force_push: "Could not force push",
  cherry_pick: "Could not cherry-pick the commit",
  revert: "Could not revert the commit",
  undo_commit: "Could not undo the commit",
  resolve: "Could not resolve the conflict",
  continue: "Could not continue",
  skip: "Could not skip the commit",
  abort: "Could not abort",
};

/** Null when the panel already shows the outcome. */
function doneTitle(action: GitPanelAction): string | null {
  switch (action.kind) {
    case "create_branch":
      return action.switchTo ? null : `Created ${action.name}`;
    case "delete_branch":
      return `Deleted ${action.name}`;
    case "merge":
      return action.mode === "squash"
        ? `${action.ref} is staged as one change to commit`
        : `Merged ${action.ref}`;
    case "rebase":
      return `Rebased onto ${action.onto}`;
    case "pull":
      return "Pulled";
    case "fetch":
      return "Fetched every remote";
    case "force_push":
      return `Force pushed ${action.branch}`;
    case "cherry_pick":
      return "Commit cherry-picked";
    case "revert":
      return "Commit reverted";
    case "undo_commit":
      return "Commit undone, its changes are staged";
    default:
      return null;
  }
}

function nothingTitle(action: GitPanelAction): string | null {
  switch (action.kind) {
    case "stash":
      return "There is nothing to stash";
    case "merge":
    case "rebase":
    case "pull":
      return "Already up to date";
    case "cherry_pick":
    case "revert":
      return "This branch already has that change";
    default:
      return null;
  }
}

function reportResult(action: GitPanelAction, result: GitPanelActResult) {
  const description = result.note === null ? {} : { description: result.note };
  if (result.status === "conflicts") {
    toastManager.add({ type: "warning", title: "There are conflicts to resolve", ...description });
    return;
  }
  if (result.status === "reused") {
    toastManager.add({
      type: "warning",
      title: "Git reused your earlier conflict resolution",
      description: ["Check the files before you go on.", result.note].filter(Boolean).join(" "),
    });
    return;
  }
  if (result.status === "blocked") return;
  const title = result.status === "done" ? doneTitle(action) : nothingTitle(action);
  const type = result.status === "done" ? "success" : "info";
  if (title !== null) toastManager.add({ type, title, ...description });
  else if (result.note !== null) toastManager.add({ type, title: result.note });
}

const failureDetail = (error: unknown): string | null =>
  typeof error === "object" && error !== null && "detail" in error
    ? typeof error.detail === "string"
      ? error.detail
      : null
    : error instanceof Error
      ? error.message
      : null;

export interface GitFolder {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly status: VcsStatusResult | null;
  readonly state: GitPanelState | null;
  /** Changes with the branch, its commits and its remotes. */
  readonly historyRevision: string;
  readonly canWrite: boolean;
  readonly running: GitPanelAction["kind"] | null;
  /**
   * Null when it failed, which it then reported. `onFailure` returns true for a failure it takes
   * care of itself.
   */
  readonly act: (
    action: GitPanelAction,
    onFailure?: (detail: string) => boolean,
  ) => Promise<GitPanelActResult | null>;
}

export function useGitFolder(environmentId: EnvironmentId, cwd: string): GitFolder {
  const runAct = useAtomCommand(codepitGitAct, { reportFailure: false });
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const [running, setRunning] = useState<GitPanelAction["kind"] | null>(null);
  // A dropped stash or a moved ref can leave the status as it was, so each action counts too.
  const [actions, setActions] = useState(0);
  const status = useEnvironmentQuery(vcsEnvironment.status({ environmentId, input: { cwd } })).data;
  const isRepo = status?.isRepo === true;
  const state = useEnvironmentQuery(
    isRepo
      ? revisionedQuery(codepitGitState({ environmentId, input: { cwd } }), null, {
          detail: JSON.stringify([actions, workingTreeStatusRevision(status)]),
        })
      : null,
  ).data;

  const act: GitFolder["act"] = async (action, onFailure) => {
    setRunning(action.kind);
    const result = await runAct({ environmentId, input: { cwd, action } });
    setRunning(null);
    setActions((count) => count + 1);
    if (result._tag === "Success") {
      reportResult(action, result.value);
      return result.value;
    }
    if (isAtomCommandInterrupted(result)) return null;
    const detail = failureDetail(squashAtomCommandFailure(result));
    if (detail !== null && onFailure?.(detail) === true) return null;
    toastManager.add({
      type: "error",
      title: FAILED[action.kind],
      ...(detail === null ? {} : { description: detail }),
    });
    return null;
  };

  return {
    environmentId,
    cwd,
    status,
    state,
    historyRevision: JSON.stringify([
      actions,
      status?.refName,
      status?.headSha,
      status?.aheadCount,
      status?.behindCount,
      status?.refsRevision,
    ]),
    canWrite,
    running,
    act,
  };
}
