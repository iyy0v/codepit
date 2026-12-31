import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@codepit/client-runtime/environment";
import {
  threadFollowsConnection,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@codepit/client-runtime/state/models";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { EnvironmentProject } from "@codepit/client-runtime/state/shell";
import { AuthSourceControlWriteScope } from "@codepit/contracts/auth";
import type { EnvironmentId, ThreadId } from "@codepit/contracts/baseSchemas";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import { isListedThreadLineage } from "@codepit/contracts/orchestrationV2";
import { branchNameFromTitle, resolveBranchNameSuffix } from "@codepit/shared/git";
import { resolveProjectScripts } from "@codepit/shared/projectScripts";
import { resolveProjectSettings } from "@codepit/shared/projectSettings";
import { useRouter } from "@tanstack/react-router";
import { use } from "react";
import { create } from "zustand";

import { toastManager } from "../components/ui/toast";
import type { DraftId } from "../composerDraftStore";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProject, readThreadShell, readThreadShells } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { vcsEnvironment } from "../state/vcs";
import { nameBranchFromMessage, pickChatBranch } from "./chatBranch";
import { CodepitFrameContext } from "./codepitFrameContext";
import { readCodepitState } from "./codepitStore";

/** Whether the chat's agent may be changing files now. */
export function isAgentWorking(shell: EnvironmentThreadShell): boolean {
  // "preparing" waits for a folder of its own, which the chat does not list yet.
  return shell.runtime?.status !== "preparing" && threadFollowsConnection(shell);
}

interface SharedFolderQuestion {
  /** Titles of the chats working in the main folder. */
  readonly others: ReadonlyArray<string>;
  /** The branch in the main folder, which the separate one starts from. */
  readonly base: string;
  /** The new branch of a chat that already started; null for one named from its first message. */
  readonly newBranch: string | null;
  readonly hasUncommittedChanges: boolean;
  readonly resolve: (answer: "separate" | "share" | null) => void;
}

export const useSharedFolderQuestion = create<{ readonly question: SharedFolderQuestion | null }>(
  () => ({ question: null }),
);

function ask(question: Omit<SharedFolderQuestion, "resolve">) {
  useSharedFolderQuestion.getState().question?.resolve(null);
  return new Promise<"separate" | "share" | null>((resolve) => {
    useSharedFolderQuestion.setState({
      question: {
        ...question,
        resolve: (answer) => {
          useSharedFolderQuestion.setState({ question: null });
          resolve(answer);
        },
      },
    });
  });
}

/** Chats whose folder the user chose, so sending does not ask about it again. */
const chosen = new Set<string>();

export function rememberChosenFolder(threadRef: ScopedThreadRef) {
  chosen.add(scopedThreadKey(threadRef));
}

async function unusedBranchName(project: EnvironmentProject, title: string) {
  const name = branchNameFromTitle(title) || "separate-work";
  const refs = await runAtomCommand(
    appAtomRegistry,
    vcsEnvironment.readRefs,
    {
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot, query: name, refKind: "local" },
    },
    { reportFailure: false },
  );
  return refs._tag === "Success"
    ? resolveBranchNameSuffix(new Set(refs.value.refs.map((ref) => ref.name.toLowerCase())), name)
    : name;
}

/** `ready` to send, from a changed chat or not; `cancelled` keeps the message unsent. */
type SharedFolderOutcome = "ready" | "cancelled";

/**
 * Checks, before a message is sent from a workspace, whether another agent is working in the main
 * folder this chat would use. The returned function gives null when nothing is in the way.
 */
export function useSharedFolderCheck(environmentId: EnvironmentId) {
  const router = useRouter();
  const inWorkspace = use(CodepitFrameContext) !== null;
  const settings = useEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);

  return (chat: {
    readonly project: Pick<EnvironmentProject, "id">;
    readonly threadId: ThreadId;
    readonly title: string;
    /** Null once the chat has started. */
    readonly draftId: DraftId | null;
  }): Promise<SharedFolderOutcome> | null => {
    const { draftId } = chat;
    const threadRef = scopeThreadRef(environmentId, chat.threadId);
    const project = readProject(scopeProjectRef(environmentId, chat.project.id));
    const rule = readCodepitState().sharedFolderRule;
    if (!inWorkspace || !canWrite || project === null || rule === "share") return null;
    if (chosen.has(scopedThreadKey(threadRef))) return null;
    const own = readThreadShell(threadRef);
    // A message to an agent already at work joins what it is doing.
    if (own !== null && (threadRuntimeIsActive(own.runtime) || !isListedThreadLineage(own.lineage)))
      return null;
    const others = readThreadShells().filter(
      (shell) =>
        shell.environmentId === environmentId &&
        shell.projectId === project.id &&
        shell.id !== chat.threadId &&
        shell.worktreePath === null &&
        isListedThreadLineage(shell.lineage) &&
        isAgentWorking(shell),
    );
    if (others.length === 0) return null;

    const check = async (): Promise<SharedFolderOutcome> => {
      const status = await runAtomCommand(
        appAtomRegistry,
        vcsEnvironment.refreshLocalStatusForPicker,
        { environmentId, input: { cwd: project.workspaceRoot, omitResult: false } },
        { reportFailure: false },
      );
      // Without a commit on a branch there is nothing a separate folder could start from.
      if (status._tag !== "Success" || "omitted" in status.value) return "ready";
      const { refName: base, headSha, hasWorkingTreeChanges } = status.value;
      if (base === null || headSha === undefined) return "ready";

      const newBranch = draftId === null ? await unusedBranchName(project, chat.title) : null;
      // A started chat may have left work in the main folder, so moving it always takes a yes.
      const automatic = rule === "separate" && newBranch === null;
      const answer = automatic
        ? "separate"
        : await ask({
            others: others.map((shell) => shell.title),
            base,
            newBranch,
            hasUncommittedChanges: hasWorkingTreeChanges,
          });
      if (answer === null) return "cancelled";
      if (answer === "separate") {
        if (draftId !== null) {
          // From the local branch: its unpushed commits are what the other agent builds on.
          nameBranchFromMessage(draftId, base, false);
        } else if (newBranch !== null) {
          const moved = await pickChatBranch({
            router,
            chat: { kind: "thread", threadRef },
            project,
            scripts: resolveProjectScripts(
              resolveProjectSettings(settings, project.id, project).settings,
              project,
            ),
            choice: { kind: "create", name: newBranch, from: base },
            leavesChangesIn: hasWorkingTreeChanges ? "the main folder" : null,
          });
          if (!moved) return "cancelled";
        }
      }
      rememberChosenFolder(threadRef);
      if (automatic) {
        toastManager.add({
          type: "info",
          title: "This chat works in a separate folder",
          description: `Another agent is working in the main folder. The separate folder starts from the last commit on ${base}.`,
        });
      }
      return "ready";
    };
    return check();
  };
}
