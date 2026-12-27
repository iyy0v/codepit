import { scopeThreadRef } from "@codepit/client-runtime/environment";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import type { ThreadId } from "@codepit/contracts/baseSchemas";
import type { CodepitPlanJob, CodepitPlanRunActInput } from "@codepit/contracts/codepit";
import type { ModelSelection } from "@codepit/contracts/modelSelection";
import type { RuntimeMode } from "@codepit/contracts/providerPolicy";
import { DEFAULT_PHASE_INSTRUCTIONS, preparePlanPrompt } from "@codepit/shared/planRun";
import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { use } from "react";

import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadShell } from "../state/entities";
import { useEnvironmentQueryData } from "../state/query";
import { buildThreadRouteParams } from "../threadRoutes";
import { CodepitFrameContext } from "./codepitFrameContext";
import { openCodepitTab } from "./codepitNavigation";
import { codepitPlanRunAct, codepitPlanRunLive, codepitPlanRunStart } from "./codepitRpc";
import { readCodepitState, type CodepitTab } from "./codepitStore";

/** What a phase's session starts with, taken from the chat it is run from. */
export interface PhaseRunSettings {
  readonly modelSelection: ModelSelection | undefined;
  readonly runtimeMode: RuntimeMode;
}

const NO_JOBS: ReadonlyArray<CodepitPlanJob> = [];

const isCurrent = (job: CodepitPlanJob) =>
  job.status === "starting" || job.status === "running" || job.status === "attention";

function reportFailure(title: string, cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause);
  toastManager.add({
    type: "error",
    title,
    ...(error instanceof Error ? { description: error.message } : {}),
  });
}

/** The sessions running a plan's phases, and what starts, stops and opens them. */
export function usePlanRun(
  threadRef: ScopedThreadRef | null,
  planPath: string | null,
  readSettings: () => PhaseRunSettings,
) {
  const router = useRouter();
  const frame = use(CodepitFrameContext);
  const chat = useThreadShell(threadRef);
  const jobs =
    useEnvironmentQueryData(
      threadRef === null || planPath === null
        ? null
        : codepitPlanRunLive({ environmentId: threadRef.environmentId, input: { planPath } }),
    )?.jobs ?? NO_JOBS;
  const current = jobs.find(isCurrent) ?? null;
  const session = useThreadShell(
    threadRef === null || current === null || current.threadId === null
      ? null
      : scopeThreadRef(threadRef.environmentId, current.threadId),
  );
  const mayRun = useAtomValue(codepitPlanRunStart.permissionAtom(threadRef?.environmentId ?? null));
  if (threadRef === null || planPath === null) return null;

  const { environmentId, threadId } = threadRef;
  return {
    jobs,
    current,
    /** Its session waits for an answer or an approval. */
    asks: session?.hasPendingApprovals === true || session?.hasPendingUserInput === true,
    isActive: current !== null || jobs.some((job) => job.status === "queued"),
    // A draft has no thread yet to take the project and folder from.
    canRun: mayRun && chat !== null,
    start: async (nodeId: string | null) => {
      const settings = readSettings();
      const modelSelection = settings.modelSelection ?? chat?.modelSelection;
      if (modelSelection === undefined) return;
      const result = await runAtomCommand(
        appAtomRegistry,
        codepitPlanRunStart,
        {
          environmentId,
          input: {
            planPath,
            nodeId,
            threadId,
            modelSelection,
            runtimeMode: settings.runtimeMode,
            instructions: readCodepitState().phaseInstructions ?? DEFAULT_PHASE_INSTRUCTIONS,
          },
        },
        { reportFailure: false },
      );
      if (result._tag === "Failure") reportFailure("Could not run the plan", result.cause);
    },
    act: async (action: CodepitPlanRunActInput["action"]) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        codepitPlanRunAct,
        { environmentId, input: { planPath, action } },
        { reportFailure: false },
      );
      if (result._tag === "Failure") reportFailure("Could not change the run", result.cause);
    },
    openSession: (sessionId: ThreadId) => {
      const workspace = readCodepitState().workspaces.find(
        (candidate) => candidate.id === frame?.workspaceId,
      );
      if (workspace === undefined) {
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(environmentId, sessionId)),
        });
        return;
      }
      let tab: CodepitTab | undefined = workspace.tabs.find(
        (candidate) => candidate.kind === "agent" && candidate.threadId === sessionId,
      );
      if (tab === undefined) {
        tab = {
          id: randomUUID(),
          kind: "agent",
          environmentId,
          threadId: sessionId,
          draftId: null,
        };
        readCodepitState().addTab(workspace.id, tab);
      }
      openCodepitTab(router, workspace, tab);
    },
    /** Leaves the request in the composer: the agent that wrote the plan answers it best. */
    askToPrepare: () => {
      const store = useComposerDraftStore.getState();
      const existing = store.getComposerDraft(threadRef)?.prompt.trimEnd() ?? "";
      const text = preparePlanPrompt(planPath);
      store.setPrompt(threadRef, existing === "" ? text : `${existing}\n\n${text}`);
    },
  };
}
export type PlanRunView = NonNullable<ReturnType<typeof usePlanRun>>;
