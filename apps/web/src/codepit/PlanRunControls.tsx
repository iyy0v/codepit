import type { CodepitPlanJob } from "@codepit/contracts/codepit";
import { DEFAULT_PHASE_INSTRUCTIONS } from "@codepit/shared/planRun";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Textarea } from "../components/ui/textarea";
import { readCodepitState, useCodepitStore } from "./codepitStore";
import type { PlanRunView } from "./planRuns";

function attentionText(job: CodepitPlanJob): string {
  switch (job.reason) {
    case "stopped":
      return "Its session was stopped.";
    case "failed":
      return job.detail ? `Its session failed: ${job.detail}` : "Its session failed.";
    case "launch-failed":
      return job.detail ? `It could not start: ${job.detail}` : "It could not start.";
    case "closed":
      return "Its session was deleted.";
    case "plan-changed":
      return "It is no longer in the plan.";
    default:
      return "Its session ended with tasks left. Reply there and the plan goes on once they are ticked.";
  }
}

/** Why a plan's run waits for the user, and the ways on. */
export function PlanRunNotice(props: { readonly run: PlanRunView }) {
  const { current, asks } = props.run;
  if (current === null || (current.status !== "attention" && !asks)) return null;
  const { threadId } = current;
  return (
    <div className="mx-3 mb-2 flex shrink-0 flex-col gap-2 rounded-md border border-warning/40 bg-warning/8 p-2">
      <p className="text-xs/5 wrap-anywhere">
        <span className="font-medium">{current.title}</span>
        <br />
        <span className="text-muted-foreground">
          {current.status === "attention"
            ? attentionText(current)
            : "Its agent is asking you something."}
        </span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {threadId !== null && current.reason !== "closed" && current.reason !== "launch-failed" ? (
          <Button size="compact" onClick={() => props.run.openSession(threadId)}>
            Open session
          </Button>
        ) : null}
        {current.status === "attention" ? (
          <>
            <Button
              size="compact"
              variant="outline"
              title="Run this phase again in a new session"
              onClick={() => void props.run.act("retry")}
            >
              Retry
            </Button>
            <Button
              size="compact"
              variant="outline"
              title="Leave this phase as it is and go on"
              onClick={() => void props.run.act("skip")}
            >
              Skip
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function PhaseInstructionsDialog(props: { readonly onClose: () => void }) {
  const saved = useCodepitStore((state) => state.phaseInstructions);
  const [text, setText] = useState(saved ?? DEFAULT_PHASE_INSTRUCTIONS);
  const save = () => {
    const trimmed = text.trim();
    readCodepitState().setPhaseInstructions(
      trimmed === "" || trimmed === DEFAULT_PHASE_INSTRUCTIONS ? null : trimmed,
    );
    props.onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Phase instructions</DialogTitle>
          <DialogDescription>
            Every phase you run starts a new session with these instructions, after the plan, the
            phase and its file. They apply to all your plans.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Textarea
            aria-label="Phase instructions"
            rows={14}
            maxLength={20_000}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setText(DEFAULT_PHASE_INSTRUCTIONS)}>
            Reset to default
          </Button>
          <Button variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Save</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
