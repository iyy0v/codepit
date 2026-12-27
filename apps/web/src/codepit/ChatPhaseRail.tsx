import type { OrchestrationV2PlanStep } from "@codepit/contracts/orchestrationV2";
import { scopedThreadKey } from "@codepit/client-runtime/environment";
import type { ScopedThreadRef } from "@codepit/contracts/environment";
import { formatDuration } from "@codepit/shared/orchestrationTimingCopy";
import type { CodepitPlanJob } from "@codepit/contracts/codepit";
import type { PlanNode, PlanTree } from "@codepit/shared/planDocument";
import { isInside, isRunnable, isSameBranch } from "@codepit/shared/planRun";
import {
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  EllipsisIcon,
  FileTextIcon,
  ListChecksIcon,
  ListTreeIcon,
  MessageSquareIcon,
  PanelLeftCloseIcon,
  PlayIcon,
  SquareIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import {
  selectThreadRightPanelState,
  useRightPanelStore,
  type FileTabMode,
} from "../rightPanelStore";
import type { TaskListPlan } from "../session-logic";
import { textDirection } from "../textDirection";
import { useChatPlan } from "./chatPlan";
import { readCodepitState, useCodepitStore } from "./codepitStore";
import { PhaseInstructionsDialog, PlanRunNotice } from "./PlanRunControls";
import { usePlanRun, type PhaseRunSettings, type PlanRunView } from "./planRuns";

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

type NodeState = StepStatus | "partial" | "queued" | "attention";

const NODE_LABEL: Record<NodeState, string> = {
  ...STATUS_LABEL,
  partial: "Partly done",
  queued: "Queued",
  attention: "Needs you",
};

/** Where a phase stands: its own run first, then what the plan's files say. */
function nodeState(node: PlanNode, run: PlanRunView | null, isWorking: boolean): NodeState {
  const current = run?.current ?? null;
  // A phase shows what the run inside it is at, too.
  if (current !== null && isInside(current.nodeId, node.id)) {
    return current.status === "attention" || run?.asks === true ? "attention" : "running";
  }
  if (node.status === "completed") return "completed";
  if (run?.jobs.some((job) => job.nodeId === node.id && job.status === "queued")) return "queued";
  if (node.status === "pending") return "pending";
  const isWorkedOn =
    current === null
      ? isWorking
      : current.status !== "attention" && isInside(node.id, current.nodeId);
  return isWorkedOn ? "running" : "partial";
}

function NodeCircle({ state }: { readonly state: NodeState }) {
  switch (state) {
    case "attention":
      return <TriangleAlertIcon className="size-4 shrink-0 text-warning" />;
    case "queued":
      return <ClockIcon className="size-4 shrink-0 text-muted-foreground" />;
    case "partial":
      return (
        <span className="flex size-4 shrink-0 items-center justify-center rounded-full border-2 border-ring">
          <span className="size-1.5 rounded-full bg-ring" />
        </span>
      );
    default:
      return <PhaseCircle status={state} />;
  }
}

const dotClass = (status: StepStatus) =>
  status === "completed"
    ? "bg-success"
    : status === "running"
      ? "bg-ring"
      : "border border-muted-foreground/50";

const HEADER_BUTTON =
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground";

function RailHeader(props: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly done: number;
  readonly total: number;
  readonly progress: number;
  readonly action?: ReactNode;
  readonly menu?: ReactNode;
  readonly onCollapse: () => void;
}) {
  return (
    <header className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
      <div className="flex items-center gap-2">
        {props.icon}
        {props.title}
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            props.done === props.total ? "text-success-foreground" : "text-muted-foreground",
          )}
        >
          {props.done}/{props.total}
        </span>
        <span className="ml-auto flex shrink-0 items-center">
          {props.action}
          {props.menu}
          <button
            type="button"
            aria-label="Hide phases"
            className={HEADER_BUTTON}
            onClick={props.onCollapse}
          >
            <PanelLeftCloseIcon className="size-3.5" />
          </button>
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-ring"
          style={{ width: `${props.progress * 100}%` }}
        />
      </div>
    </header>
  );
}

function StepRows(props: {
  readonly steps: TaskListPlan["steps"];
  readonly titleOf: (text: string, index: number) => string;
}) {
  return props.steps.map((step, index) => {
    const title = props.titleOf(step.text, index);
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
  });
}

interface PlanTreeActions {
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly onToggle: (id: string, expanded: boolean) => void;
  readonly shownPath: string | null;
  readonly onOpen: (path: string) => void;
  readonly run: PlanRunView | null;
  /** This chat's agent is at work, on the plan unless a phase runs in a session of its own. */
  readonly isWorking: boolean;
}

/** Runs a phase with everything under it, and opens the session that did. */
function NodeRunButtons(props: {
  readonly node: PlanNode;
  readonly depth: number;
  readonly run: PlanRunView;
}) {
  const { node, run } = props;
  const job: CodepitPlanJob | undefined = run.jobs.find(
    (candidate) => candidate.nodeId === node.id,
  );
  const threadId = job?.threadId ?? null;
  const isTaken = run.jobs.some(
    (other) =>
      (other.status === "queued" ||
        other.status === "starting" ||
        other.status === "running" ||
        other.status === "attention") &&
      isSameBranch(other.nodeId, node.id),
  );
  const mayRun = run.canRun && !isTaken && node.status !== "completed" && isRunnable(node);
  return (
    <>
      {threadId !== null ? (
        <button
          type="button"
          aria-label={`Open the session of ${node.title}`}
          title="Open its session"
          className={ROW_BUTTON}
          onClick={() => run.openSession(threadId)}
        >
          <MessageSquareIcon className="size-3" />
        </button>
      ) : null}
      {mayRun ? (
        <button
          type="button"
          aria-label={`Run ${node.title}`}
          title={
            node.children.length > 0
              ? "Run this phase and everything under it in a new session"
              : "Run this phase in a new session"
          }
          className={cn(
            ROW_BUTTON,
            props.depth > 0 &&
              "opacity-0 group-hover/node:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
          )}
          onClick={() => void run.start(node.id)}
        >
          <PlayIcon className="size-3" />
        </button>
      ) : null}
    </>
  );
}

const ROW_BUTTON =
  "mt-1.5 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground";

function PlanRows(
  props: PlanTreeActions & { readonly nodes: ReadonlyArray<PlanNode>; readonly depth: number },
) {
  const { depth, expanded, onToggle, onOpen, shownPath, run, isWorking } = props;
  return props.nodes.map((node) => {
    const hasChildren = node.children.length > 0;
    // Work under way opens by itself; the rest stays one line until asked for.
    const isExpanded = hasChildren && (expanded[node.id] ?? node.status === "running");
    const state = nodeState(node, run, isWorking);
    const doc = node.docMissing ? null : node.docPath;
    const isShown = doc !== null && doc === shownPath;
    const hint =
      doc !== null
        ? `${node.title}\nOpen ${doc.split(/[\\/]/).at(-1)}`
        : node.docMissing
          ? `${node.title}\n${node.docPath!.split(/[\\/]/).at(-1)} isn't written yet`
          : node.title;
    return (
      <li key={node.id} className="list-none">
        <div
          className={cn(
            "group/node flex items-start gap-1 rounded-md pr-1.5 hover:bg-accent/60",
            state === "running" && depth === 0 && "bg-accent",
            isShown && "bg-accent ring-1 ring-border ring-inset",
          )}
          style={{ paddingLeft: depth * 14 }}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-label={isExpanded ? "Collapse" : "Expand"}
              aria-expanded={isExpanded}
              className="flex h-8 w-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground"
              onClick={() => onToggle(node.id, !isExpanded)}
            >
              <ChevronRightIcon className={cn("size-3", isExpanded && "rotate-90")} />
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <button
            type="button"
            title={hint}
            aria-current={isShown || undefined}
            className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 py-1.5 text-start"
            onClick={() => {
              if (doc !== null) onOpen(doc);
              else if (hasChildren) onToggle(node.id, !isExpanded);
              else onOpen(node.sourcePath);
            }}
          >
            <span className="flex h-5 items-center">
              <NodeCircle state={state} />
            </span>
            <span
              className={cn(
                "line-clamp-3 min-w-0 flex-1 text-xs/5 wrap-anywhere",
                state === "completed" && "text-muted-foreground",
                (state === "running" || state === "attention") && "font-medium text-foreground",
              )}
              dir={textDirection(node.title)}
            >
              <span className="sr-only">{NODE_LABEL[state]}: </span>
              {node.title}
            </span>
            {node.total > 0 ? (
              <span className="shrink-0 text-2xs/5 text-muted-foreground/70 tabular-nums">
                {node.done}/{node.total}
              </span>
            ) : null}
            {doc !== null ? (
              <span className="flex h-5 shrink-0 items-center">
                <FileTextIcon className="size-3 text-muted-foreground/60 group-hover/node:text-foreground" />
              </span>
            ) : null}
          </button>
          {run === null ? null : <NodeRunButtons node={node} depth={depth} run={run} />}
        </div>
        {isExpanded ? (
          <ol className="flex flex-col gap-0.5 pt-0.5">
            <PlanRows {...props} nodes={node.children} depth={depth + 1} />
          </ol>
        ) : null}
      </li>
    );
  });
}

function PlanMenu(props: {
  readonly plan: PlanTree | null;
  readonly others: ReadonlyArray<string>;
  readonly onPick: (path: string | null) => void;
  readonly onOpen: (path: string) => void;
  readonly run: PlanRunView | null;
  readonly onEditInstructions: () => void;
}) {
  const { plan, run } = props;
  return (
    <Menu>
      <MenuTrigger
        render={<button type="button" aria-label="Plan options" className={HEADER_BUTTON} />}
      >
        <EllipsisIcon className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="start">
        {plan ? (
          <MenuItem onClick={() => props.onOpen(plan.path)}>
            <FileTextIcon /> Open plan file
          </MenuItem>
        ) : null}
        {props.others.map((path) => (
          <MenuItem key={path} onClick={() => props.onPick(path)}>
            <ListTreeIcon />
            <span className="max-w-64 truncate" title={path}>
              Show {path.split(/[\\/]/).slice(-2).join("/")}
            </span>
          </MenuItem>
        ))}
        {plan && run?.canRun ? (
          <>
            <MenuSeparator />
            <MenuItem onClick={run.askToPrepare}>Ask to prepare for separate sessions</MenuItem>
            <MenuItem onClick={props.onEditInstructions}>Edit phase instructions…</MenuItem>
          </>
        ) : null}
        {plan ? (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => props.onPick(null)}>Hide this plan</MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

function PhaseStrip(props: {
  readonly items: ReadonlyArray<{ readonly id: string; readonly status: StepStatus }>;
  readonly label: string;
  readonly className: string;
  readonly onClick: () => void;
}) {
  const { items } = props;
  const done = items.filter((item) => item.status === "completed").length;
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
      <ListChecksIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="text-2xs text-muted-foreground tabular-nums">
        {done}/{items.length}
      </span>
      <span className="flex min-h-0 flex-col items-center gap-1.5 overflow-hidden">
        {items.map((item) => (
          <span
            key={item.id}
            className={cn("size-2 shrink-0 rounded-full", dotClass(item.status))}
          />
        ))}
      </span>
    </button>
  );
}

const NO_STEPS: TaskListPlan["steps"] = [];

/**
 * Codepit: what the agent is working through, on the conversation's left: the plan the chat
 * follows as a tree of its phases and their files, and the agent's own task list. Sits inside the
 * chat area, a `@container/chat-area`; a pane too narrow to spare the width gets a strip that
 * opens it over the chat instead.
 */
export function ChatPhaseRail(props: {
  readonly steps: TaskListPlan | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly cwd: string | undefined;
  readonly onOpenFile: (path: string, tabMode?: FileTabMode) => void;
  readonly isWorking: boolean;
  readonly readRunSettings: () => PhaseRunSettings;
}) {
  const { threadRef, cwd } = props;
  const steps = props.steps?.steps ?? NO_STEPS;
  const collapsed = useCodepitStore((state) => state.phaseRailCollapsed);
  const [peek, setPeek] = useState(false);
  const [expanded, setExpanded] = useState<Readonly<Record<string, boolean>>>({});
  const [editsInstructions, setEditsInstructions] = useState(false);
  // Between turns the plan's files are the truth: a finished to-do list would keep phases done
  // that were started over since.
  const found = useChatPlan(threadRef, cwd, props.isWorking ? steps : NO_STEPS);
  const run = usePlanRun(
    threadRef,
    found === null || found.isHidden ? null : found.tree.path,
    props.readRunSettings,
  );
  const shownFile = useRightPanelStore((state) => {
    const panel = selectThreadRightPanelState(state.byThreadKey, threadRef);
    const surface = panel.isOpen
      ? panel.surfaces.find((entry) => entry.id === panel.activeSurfaceId)
      : undefined;
    return surface?.kind === "file" ? surface.relativePath : null;
  });

  const plan = found === null || found.isHidden ? null : found.tree;
  if (plan === null && steps.length === 0) return null;
  const items = plan?.nodes ?? steps;
  const done = items.filter((item) => item.status === "completed").length;
  const otherSteps =
    plan === null || found === null
      ? NO_STEPS
      : props.isWorking
        ? steps.filter((step) => found.otherSteps.some((other) => other.id === step.id))
        : steps;

  const root = cwd === undefined ? null : `${cwd.replace(/[\\/]+$/, "")}/`;
  const openFile = (path: string) =>
    props.onOpenFile(
      root !== null && path.startsWith(root) ? path.slice(root.length) : path,
      "preview",
    );
  const shownPath =
    shownFile === null || root === null || /^(?:[\\/~]|[a-z]:)/i.test(shownFile)
      ? shownFile
      : `${root}${shownFile}`;
  const menu =
    found !== null && threadRef !== null ? (
      <PlanMenu
        plan={plan}
        others={found.isHidden ? [found.tree.path, ...found.others] : found.others}
        onPick={(path) => readCodepitState().setThreadPlan(scopedThreadKey(threadRef), path)}
        onOpen={openFile}
        run={run}
        onEditInstructions={() => setEditsInstructions(true)}
      />
    ) : null;
  const runAction =
    plan === null || run === null || !run.canRun ? null : run.isActive ? (
      <button
        type="button"
        aria-label="Stop the plan"
        title="Stop the plan"
        className={HEADER_BUTTON}
        onClick={() => void run.act("stop")}
      >
        <SquareIcon className="size-3.5" />
      </button>
    ) : done < items.length ? (
      <button
        type="button"
        aria-label="Run the whole plan"
        title="Run the whole plan: phases in order, each in a new session"
        className={HEADER_BUTTON}
        onClick={() => void run.start(null)}
      >
        <PlayIcon className="size-3.5" />
      </button>
    ) : null;

  const list = (onCollapse: () => void) => (
    <div className={cn("flex min-h-0 flex-1 flex-col", plan === null ? "w-64" : "w-80")}>
      <RailHeader
        icon={
          plan === null ? (
            <ListChecksIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ListTreeIcon className="size-4 shrink-0 text-muted-foreground" />
          )
        }
        title={
          plan === null ? (
            <span className="text-sm font-medium">Phases</span>
          ) : (
            <button
              type="button"
              className="min-w-0 cursor-pointer truncate text-sm font-medium hover:underline"
              title={`${plan.title}\nOpen ${plan.path.split(/[\\/]/).at(-1)}`}
              dir={textDirection(plan.title)}
              onClick={() => openFile(plan.path)}
            >
              {plan.title}
            </button>
          )
        }
        done={done}
        total={items.length}
        progress={plan?.progress ?? done / steps.length}
        action={runAction}
        menu={menu}
        onCollapse={onCollapse}
      />
      {plan !== null && run !== null ? <PlanRunNotice run={run} /> : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        <ol className="flex flex-col gap-0.5">
          {plan === null ? (
            <StepRows steps={steps} titleOf={phaseTitle} />
          ) : (
            <PlanRows
              nodes={plan.nodes}
              depth={0}
              expanded={expanded}
              onToggle={(id, next) => setExpanded((current) => ({ ...current, [id]: next }))}
              shownPath={shownPath}
              onOpen={openFile}
              run={run}
              isWorking={props.isWorking}
            />
          )}
        </ol>
        {plan !== null && plan.nodes.length === 0 ? (
          <p className="px-1.5 text-xs text-muted-foreground">
            No phases or tasks found in this file. Headings like “Phase 1” and checkboxes show up
            here.
          </p>
        ) : null}
        {otherSteps.length > 0 ? (
          <>
            <h3 className="px-1.5 pt-3 pb-1 text-2xs font-medium text-muted-foreground">
              Agent's current steps
            </h3>
            <ol className="flex flex-col gap-0.5">
              <StepRows steps={otherSteps} titleOf={(text) => text} />
            </ol>
          </>
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <aside
        aria-label="Phases"
        data-codepit-phases=""
        className="flex max-h-full min-h-0 shrink-0 self-start rounded-br-lg border-r border-b border-border bg-sidebar"
      >
        <div className={cn("min-h-0", collapsed ? "hidden" : "flex @max-3xl/chat-area:hidden")}>
          {list(() => readCodepitState().setPhaseRailCollapsed(true))}
        </div>
        <PhaseStrip
          items={items}
          label="Show phases"
          className={collapsed ? "flex @max-3xl/chat-area:hidden" : "hidden"}
          onClick={() => readCodepitState().setPhaseRailCollapsed(false)}
        />
        <PhaseStrip
          items={items}
          label={peek ? "Hide phases" : "Show phases"}
          className="hidden @max-3xl/chat-area:flex"
          onClick={() => setPeek((value) => !value)}
        />
      </aside>
      {peek ? (
        <div
          data-codepit-phase-peek=""
          className="absolute top-0 left-10 z-30 hidden max-h-full rounded-br-lg border-r border-b border-border bg-sidebar shadow-lg @max-3xl/chat-area:flex"
        >
          {list(() => setPeek(false))}
        </div>
      ) : null}
      {editsInstructions ? (
        <PhaseInstructionsDialog onClose={() => setEditsInstructions(false)} />
      ) : null}
    </>
  );
}
