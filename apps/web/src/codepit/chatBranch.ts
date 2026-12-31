import { scopeProjectRef } from "@codepit/client-runtime/environment";
import type { EnvironmentProject } from "@codepit/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@codepit/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import type { VcsRef } from "@codepit/contracts/git";
import type { ProjectScript } from "@codepit/contracts/project";
import {
  projectScriptRuntimeEnv,
  projectScriptTerminalInput,
  setupProjectScript,
} from "@codepit/shared/projectScripts";
import type { AnyRouter } from "@tanstack/react-router";
import { mSource } from "gt-react";

import {
  deriveLocalBranchNameFromRemoteRef,
  toBranchActionErrorMessage,
} from "../components/BranchToolbar.logic";
import { toastManager } from "../components/ui/toast";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { trackPendingDraftCheckout } from "../lib/draftWorkspaceDefaults";
import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { terminalEnvironment } from "../state/terminal";
import { threadEnvironment } from "../state/threads";
import { vcsEnvironment } from "../state/vcs";
import { addTerminalTab } from "./codepitNavigation";
import { findAgentTab, readCodepitState, terminalOwnerId } from "./codepitStore";

/** The chat whose branch is picked: sent already, or still a draft. */
export type BranchChat =
  | { readonly kind: "thread"; readonly threadRef: ScopedThreadRef }
  | { readonly kind: "draft"; readonly draftId: DraftId };

interface Folder {
  readonly branch: string | null;
  /** Null for the project's main folder. */
  readonly path: string | null;
}

export type BranchChoice =
  | { readonly kind: "main"; readonly branch: string | null }
  | { readonly kind: "existing"; readonly ref: VcsRef }
  | { readonly kind: "create"; readonly name: string; readonly from: string };

function reportFailure(title: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
  toastManager.add({
    type: "error",
    title,
    description: toBranchActionErrorMessage(squashAtomCommandFailure(result), mSource),
  });
}

async function createFolder(
  project: EnvironmentProject,
  choice: Exclude<BranchChoice, { kind: "main" }>,
): Promise<Folder | null> {
  const branch =
    choice.kind === "create"
      ? { refName: choice.from, newRefName: choice.name, baseRefName: choice.from }
      : choice.ref.isRemote
        ? {
            refName: choice.ref.name,
            newRefName: deriveLocalBranchNameFromRemoteRef(choice.ref.name, choice.ref.remoteName),
          }
        : { refName: choice.ref.name };
  const result = await runAtomCommand(
    appAtomRegistry,
    vcsEnvironment.createWorktree,
    {
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot, path: null, ...branch },
    },
    { reportFailure: false },
  );
  reportFailure("Could not open the branch in its own folder", result);
  return result._tag === "Success"
    ? { path: result.value.worktree.path, branch: result.value.worktree.refName }
    : null;
}

/** A chat's launch runs the project's setup script; one that already started needs it run here. */
async function runSetupScript(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  project: EnvironmentProject,
  scripts: ReadonlyArray<ProjectScript>,
  folder: Folder,
) {
  const script = setupProjectScript(scripts);
  const found = findAgentTab(readCodepitState().workspaces, { threadId: threadRef.threadId });
  if (script === null || found === null || folder.path === null) return;
  const { workspace } = found;
  const tab = addTerminalTab(router, workspace, {
    title: script.name,
    cwd: folder.path,
    ...(folder.branch === null ? {} : { branch: folder.branch }),
    activate: false,
  });
  if (tab.kind !== "terminal") return;
  const terminal = { threadId: terminalOwnerId(workspace, tab), terminalId: tab.terminalId };
  const { environmentId } = workspace;
  const opened = await runAtomCommand(
    appAtomRegistry,
    terminalEnvironment.open,
    {
      environmentId,
      input: {
        ...terminal,
        cwd: folder.path,
        env: projectScriptRuntimeEnv({
          project: { cwd: project.workspaceRoot },
          worktreePath: folder.path,
        }),
      },
    },
    { reportFailure: false },
  );
  reportFailure(`Could not run ${script.name}`, opened);
  if (opened._tag !== "Success") return;
  await runAtomCommand(
    appAtomRegistry,
    terminalEnvironment.write,
    {
      environmentId,
      input: { ...terminal, data: projectScriptTerminalInput(script.command) },
    },
    { reportFailure: false },
  );
}

async function moveThread(threadRef: ScopedThreadRef, folder: Folder): Promise<boolean> {
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.updateMetadata,
    {
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, branch: folder.branch, worktreePath: folder.path },
    },
    { reportFailure: false },
  );
  reportFailure("Could not move the chat", result);
  return result._tag === "Success";
}

function pointDraft(draftId: DraftId, folder: Folder) {
  useComposerDraftStore.getState().setDraftThreadContext(draftId, {
    branch: folder.path === null ? null : folder.branch,
    worktreePath: folder.path,
    envMode: folder.path === null ? "local" : "worktree",
    workspaceExplicit: true,
  });
}

/** Has the unsent chat start on a new branch, in a folder of its own, named from its first message. */
export function nameBranchFromMessage(
  draftId: DraftId,
  base: string | null,
  startFromOrigin: boolean,
) {
  useComposerDraftStore.getState().setDraftThreadContext(draftId, {
    branch: base,
    worktreePath: null,
    envMode: "worktree",
    workspaceExplicit: true,
    startFromOrigin,
  });
}

/**
 * Puts the chat on a branch, in that branch's own folder, which is made when it has none.
 * False when it failed, which the user was told, and the chat stays where it was.
 */
export async function pickChatBranch(input: {
  readonly router: AnyRouter;
  readonly chat: BranchChat;
  readonly project: EnvironmentProject;
  readonly scripts: ReadonlyArray<ProjectScript>;
  readonly choice: BranchChoice;
  /** Where the chat's uncommitted changes stay behind; null when it has none. */
  readonly leavesChangesIn: string | null;
}): Promise<boolean> {
  const { chat, choice, project } = input;
  const ready: Folder | null =
    choice.kind === "main"
      ? { path: null, branch: choice.branch }
      : choice.kind === "existing" && choice.ref.worktreePath !== null
        ? { path: choice.ref.worktreePath, branch: choice.ref.name }
        : null;

  if (chat.kind === "draft") {
    // A message sent while the folder is being made waits for it.
    const checkout = Promise.withResolvers<boolean>();
    const isCurrent = trackPendingDraftCheckout(
      chat.draftId,
      scopeProjectRef(project.environmentId, project.id),
      checkout.promise,
    );
    const folder = ready ?? (choice.kind === "main" ? null : await createFolder(project, choice));
    if (folder !== null && isCurrent()) pointDraft(chat.draftId, folder);
    checkout.resolve(folder !== null);
    return folder !== null;
  }

  const folder = ready ?? (choice.kind === "main" ? null : await createFolder(project, choice));
  if (folder === null || !(await moveThread(chat.threadRef, folder))) return false;
  if (input.leavesChangesIn !== null) {
    toastManager.add({
      type: "info",
      title: `The uncommitted changes stayed in ${input.leavesChangesIn}`,
      description: "The chat works in the new folder from here on.",
    });
  }
  if (ready === null) {
    await runSetupScript(input.router, chat.threadRef, project, input.scripts, folder);
  }
  return true;
}

/** Deletes a branch's own folder once the user agrees. The branch and its commits stay. */
export async function removeBranchFolder(project: EnvironmentProject, ref: VcsRef) {
  const path = ref.worktreePath;
  if (path === null) return;
  const terminals = readCodepitState().workspaces.flatMap((workspace) =>
    workspace.tabs
      .filter((tab) => tab.kind === "terminal" && tab.cwd === path)
      .map((tab) => ({ workspaceId: workspace.id, tabId: tab.id })),
  );
  const confirmed = await readLocalApi()?.dialogs.confirm(
    [
      `Remove the folder of ${ref.name}?`,
      `The branch and its commits stay. Files Git ignores, such as .env, are deleted with ${path}.`,
      ...(terminals.length > 0 ? ["Terminal tabs opened in it close."] : []),
    ].join("\n"),
    { variant: "destructive" },
  );
  if (!confirmed) return;
  const result = await runAtomCommand(
    appAtomRegistry,
    vcsEnvironment.removeWorktree,
    { environmentId: project.environmentId, input: { cwd: project.workspaceRoot, path } },
    { reportFailure: false },
  );
  if (result._tag !== "Success") {
    if (/modified or untracked/.test(String(squashAtomCommandFailure(result)))) {
      toastManager.add({
        type: "warning",
        title: `${ref.name} has uncommitted changes`,
        description: "Commit or stash them, then remove its folder.",
      });
    } else reportFailure(`Could not remove the folder of ${ref.name}`, result);
    return;
  }
  // A chat already sent gets the folder back with its next message; an unsent one would not start.
  const { getDraftSession } = useComposerDraftStore.getState();
  for (const tab of readCodepitState().workspaces.flatMap((workspace) => workspace.tabs)) {
    if (tab.kind !== "agent" || tab.draftId === null) continue;
    const draftId = DraftId.make(tab.draftId);
    if (getDraftSession(draftId)?.worktreePath === path) {
      pointDraft(draftId, { branch: null, path: null });
    }
  }
  for (const { workspaceId, tabId } of terminals) readCodepitState().removeTab(workspaceId, tabId);
}
