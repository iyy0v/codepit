import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  CodepitDockerAction,
  CodepitDockerContainer,
  CodepitDockerListResult,
} from "@codepit/contracts/codepit";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCwIcon,
  ScrollTextIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { codepitDockerAction, codepitDockerList, codepitDockerLogs } from "../codepitRpc";
import type { CodepitWorkspace } from "../codepitStore";

const REFRESH_MS = 5000;
const ICON_BUTTON =
  "inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

function stateDot(state: string) {
  if (state === "running") return "bg-success";
  if (state === "restarting" || state === "paused") return "bg-warning";
  if (state === "dead") return "bg-destructive";
  return "bg-muted-foreground/40";
}

async function listContainers(environmentId: EnvironmentId) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitDockerList,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  return result._tag === "Success" ? result.value : null;
}

function ContainerRow(props: {
  readonly environmentId: EnvironmentId;
  readonly container: CodepitDockerContainer;
  readonly onChanged: () => void;
}) {
  const { container } = props;
  const [busy, setBusy] = useState<CodepitDockerAction | null>(null);
  const [logs, setLogs] = useState<string | null>(null);
  const running = container.state === "running";

  const act = async (action: CodepitDockerAction) => {
    setBusy(action);
    const result = await runAtomCommand(
      appAtomRegistry,
      codepitDockerAction,
      { environmentId: props.environmentId, input: { id: container.id, action } },
      { reportFailure: false },
    );
    setBusy(null);
    if (result._tag !== "Success") {
      toastManager.add({ type: "error", title: `Could not ${action} ${container.name}` });
    }
    props.onChanged();
  };

  const loadLogs = async () => {
    const result = await runAtomCommand(
      appAtomRegistry,
      codepitDockerLogs,
      { environmentId: props.environmentId, input: { id: container.id, tail: 300 } },
      { reportFailure: false },
    );
    setLogs(
      result._tag === "Success" ? result.value.text || "(no output)" : "Could not read logs.",
    );
  };

  return (
    <li className="flex list-none flex-col rounded-md hover:bg-sidebar-row-hover/50">
      <div className="group/container flex min-w-0 items-center gap-2 px-2 py-1.5">
        <span className={cn("size-2 shrink-0 rounded-full", stateDot(container.state))} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm text-sidebar-foreground" title={container.name}>
            {container.composeService ?? container.name}
          </span>
          <span className="truncate text-2xs text-muted-foreground" title={container.ports}>
            {container.status}
            {container.ports ? ` · ${container.ports}` : ""}
          </span>
        </div>
        <div className="flex shrink-0 items-center">
          {running ? (
            <>
              <button
                type="button"
                aria-label={`Restart ${container.name}`}
                title="Restart"
                className={ICON_BUTTON}
                disabled={busy !== null}
                onClick={() => void act("restart")}
              >
                <RotateCwIcon className={cn("size-3.5", busy === "restart" && "opacity-50")} />
              </button>
              <button
                type="button"
                aria-label={`Stop ${container.name}`}
                title="Stop"
                className={ICON_BUTTON}
                disabled={busy !== null}
                onClick={() => void act("stop")}
              >
                <SquareIcon className="size-3.5" />
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label={`Start ${container.name}`}
              title="Start"
              className={ICON_BUTTON}
              disabled={busy !== null}
              onClick={() => void act("start")}
            >
              <PlayIcon className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            aria-label={`Logs of ${container.name}`}
            aria-pressed={logs !== null}
            title="Logs"
            className={cn(ICON_BUTTON, logs !== null && "text-foreground")}
            onClick={() => (logs === null ? void loadLogs() : setLogs(null))}
          >
            <ScrollTextIcon className="size-3.5" />
          </button>
        </div>
      </div>
      {logs !== null ? (
        <div className="relative mx-2 mb-2">
          <button
            type="button"
            aria-label="Reload logs"
            title="Reload logs"
            className={cn(ICON_BUTTON, "absolute top-1 right-1 bg-background")}
            onClick={() => void loadLogs()}
          >
            <RefreshCwIcon className="size-3" />
          </button>
          <pre
            ref={(node) => {
              if (node) node.scrollTop = node.scrollHeight;
            }}
            className="max-h-64 overflow-auto rounded-md bg-background p-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap text-muted-foreground"
          >
            {logs}
          </pre>
        </div>
      ) : null}
    </li>
  );
}

function ProjectGroup(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly containers: ReadonlyArray<CodepitDockerContainer>;
  readonly highlighted: boolean;
  readonly onChanged: () => void;
}) {
  const [open, setOpen] = useState(true);
  const running = props.containers.filter((container) => container.state === "running").length;
  return (
    <section className="flex flex-col">
      <button
        type="button"
        className={cn(
          "flex h-7 items-center gap-1 rounded-md px-1 text-left text-xs font-medium",
          props.highlighted ? "text-sidebar-foreground" : "text-muted-foreground",
        )}
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDownIcon className="size-3.5" />
        ) : (
          <ChevronRightIcon className="size-3.5" />
        )}
        <span className="min-w-0 flex-1 truncate">{props.label}</span>
        <span className="font-normal tabular-nums">
          {running}/{props.containers.length}
        </span>
      </button>
      {open ? (
        <ul className="flex flex-col">
          {props.containers.map((container) => (
            <ContainerRow
              key={container.id}
              environmentId={props.environmentId}
              container={container}
              onChanged={props.onChanged}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Containers on the host, grouped by Compose project; this workspace's projects come first. */
export function DockerTool(props: {
  readonly environmentId: EnvironmentId;
  readonly workspace: CodepitWorkspace | null;
}) {
  const [list, setList] = useState<CodepitDockerListResult | null>(null);
  const { environmentId } = props;

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- polls the host's docker daemon while the panel is open
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void listContainers(environmentId).then((next) => {
        if (!cancelled && next !== null) setList(next);
      });
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [environmentId]);

  const refresh = () => {
    void listContainers(environmentId).then((next) => {
      if (next !== null) setList(next);
    });
  };
  if (list === null) {
    return <p className="px-3 py-2 text-xs text-muted-foreground">Asking Docker…</p>;
  }
  if (!list.available) {
    return (
      <div className="flex flex-col gap-1 px-3 py-2 text-xs text-muted-foreground">
        <p>Docker isn't reachable on this machine.</p>
        {list.detail ? <p className="font-mono text-2xs">{list.detail}</p> : null}
      </div>
    );
  }
  const cwd = props.workspace?.cwd ?? null;
  const groups = new Map<string, CodepitDockerContainer[]>();
  for (const container of list.containers) {
    const key = container.composeProject ?? "Standalone containers";
    groups.set(key, [...(groups.get(key) ?? []), container]);
  }
  const ordered = [...groups.entries()]
    .map(([label, containers]) => ({
      label,
      containers,
      highlighted:
        cwd !== null &&
        containers.some(
          (container) =>
            container.composeWorkingDir !== null &&
            (container.composeWorkingDir === cwd ||
              container.composeWorkingDir.startsWith(`${cwd}/`)),
        ),
    }))
    .toSorted(
      (a, b) => Number(b.highlighted) - Number(a.highlighted) || a.label.localeCompare(b.label),
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 py-2">
      {ordered.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">No containers yet.</p>
      ) : (
        ordered.map((group) => (
          <ProjectGroup
            key={group.label}
            environmentId={environmentId}
            label={group.label}
            containers={group.containers}
            highlighted={group.highlighted}
            onChanged={refresh}
          />
        ))
      )}
    </div>
  );
}
