import type { OrchestrationV2PlanStep } from "@codepit/contracts/orchestrationV2";
import { formatDuration } from "@codepit/shared/orchestrationTimingCopy";
import { CheckIcon, ListChecksIcon, PanelLeftCloseIcon } from "lucide-react";
import { useState } from "react";

import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import type { TaskListPlan } from "../session-logic";
import { textDirection } from "../textDirection";
import { readCodepitState, useCodepitStore } from "./codepitStore";

type StepStatus = OrchestrationV2PlanStep["status"];

const STATUS_LABEL: Record<StepStatus, string> = {
  pending: "Not started",
  running: "In progress",
  completed: "Done",
};

/** "Phase 2: Wire the API", unless the agent already numbered its step that way. */
export function phaseTitle(text: string, index: number): string {
  return /^phase\s*\d+/i.test(text) ? text : `Phase ${index + 1}: ${text}`;
}

function PhaseCircle({ status }: { readonly status: StepStatus }) {
  if (status === "completed") {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-success text-white">
        <CheckIcon className="size-2.5" strokeWidth={3.5} />
      </span>
    );
  }
  if (status === "running") {
    return (
      // The spinner inherits its color, so the theme accent comes from this wrapper.
      <span className="flex shrink-0 text-ring">
        <Spinner size="md" aria-label="In progress" />
      </span>
    );
  }
  return <span className="size-4 shrink-0 rounded-full border-2 border-muted-foreground/40" />;
}

const dotClass = (status: StepStatus) =>
  status === "completed"
    ? "bg-success"
    : status === "running"
      ? "bg-ring"
      : "border border-muted-foreground/50";

function PhaseList(props: { readonly plan: TaskListPlan; readonly onCollapse?: () => void }) {
  const { steps } = props.plan;
  const done = steps.filter((step) => step.status === "completed").length;
  return (
    <div className="flex min-h-0 w-64 flex-1 flex-col">
      <header className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <ListChecksIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="text-sm font-medium">Phases</span>
          <span
            className={cn(
              "text-xs tabular-nums",
              done === steps.length ? "text-success-foreground" : "text-muted-foreground",
            )}
          >
            {done}/{steps.length}
          </span>
          {props.onCollapse ? (
            <button
              type="button"
              aria-label="Hide phases"
              className="ml-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={props.onCollapse}
            >
              <PanelLeftCloseIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-ring"
            style={{ width: `${(done / Math.max(1, steps.length)) * 100}%` }}
          />
        </div>
      </header>
      <ol className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 pb-3">
        {steps.map((step, index) => {
          const title = phaseTitle(step.text, index);
          return (
            <li
              key={step.id}
              className={cn(
                "flex list-none items-start gap-2.5 rounded-md px-1.5 py-1.5",
                step.status === "running" && "bg-accent",
              )}
            >
              <span className="flex h-5 items-center">
                <PhaseCircle status={step.status} />
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 text-xs/5 wrap-anywhere",
                  step.status === "completed" && "text-muted-foreground",
                  step.status === "running" && "font-medium text-foreground",
                )}
                dir={textDirection(title)}
              >
                <span className="sr-only">{STATUS_LABEL[step.status]}: </span>
                {title}
              </span>
              {step.status === "completed" && step.durationMs !== undefined ? (
                <span className="shrink-0 text-2xs/5 text-muted-foreground/70 tabular-nums">
                  {formatDuration(step.durationMs)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function PhaseStrip(props: {
  readonly plan: TaskListPlan;
  readonly label: string;
  readonly className: string;
  readonly onClick: () => void;
}) {
  const { steps } = props.plan;
  const done = steps.filter((step) => step.status === "completed").length;
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      className={cn(
        "w-10 shrink-0 cursor-pointer flex-col items-center gap-2 py-3 hover:bg-accent",
        props.className,
      )}
      onClick={props.onClick}
    >
      <ListChecksIcon className="size-4 text-muted-foreground" />
      <span className="text-2xs text-muted-foreground tabular-nums">
        {done}/{steps.length}
      </span>
      <span className="flex min-h-0 flex-col items-center gap-1.5 overflow-hidden">
        {steps.map((step) => (
          <span
            key={step.id}
            className={cn("size-2 shrink-0 rounded-full", dotClass(step.status))}
          />
        ))}
      </span>
    </button>
  );
}

/**
 * Codepit: the agent's task list as phases on the conversation's left. Sits inside the chat area,
 * a `@container/chat-area`; a pane too narrow to spare the width gets a strip that opens it over
 * the chat instead.
 */
export function ChatPhaseRail({ plan }: { readonly plan: TaskListPlan | null }) {
  const collapsed = useCodepitStore((state) => state.phaseRailCollapsed);
  const [peek, setPeek] = useState(false);
  if (plan === null) return null;
  return (
    <>
      <aside
        aria-label="Phases"
        data-codepit-phases=""
        className="flex min-h-0 shrink-0 border-r border-border bg-sidebar"
      >
        <div className={cn("min-h-0", collapsed ? "hidden" : "flex @max-3xl/chat-area:hidden")}>
          <PhaseList
            plan={plan}
            onCollapse={() => readCodepitState().setPhaseRailCollapsed(true)}
          />
        </div>
        <PhaseStrip
          plan={plan}
          label="Show phases"
          className={collapsed ? "flex @max-3xl/chat-area:hidden" : "hidden"}
          onClick={() => readCodepitState().setPhaseRailCollapsed(false)}
        />
        <PhaseStrip
          plan={plan}
          label={peek ? "Hide phases" : "Show phases"}
          className="hidden @max-3xl/chat-area:flex"
          onClick={() => setPeek((value) => !value)}
        />
      </aside>
      {peek ? (
        <div
          data-codepit-phase-peek=""
          className="absolute top-0 bottom-0 left-10 z-30 hidden border-r border-border bg-sidebar shadow-lg @max-3xl/chat-area:flex"
        >
          <PhaseList plan={plan} onCollapse={() => setPeek(false)} />
        </div>
      ) : null}
    </>
  );
}
