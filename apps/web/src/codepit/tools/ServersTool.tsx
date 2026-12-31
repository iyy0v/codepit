import type { CodepitListPortsResult } from "@codepit/contracts/codepit";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { ThreadServersPanel } from "../../components/chat/ThreadServersPanel";
import { readLocalApi } from "../../localApi";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { codepitListPorts } from "../codepitRpc";
import {
  readCodepitState,
  useCodepitStore,
  terminalOwnerId,
  type CodepitTerminalTab,
  type CodepitWorkspace,
} from "../codepitStore";
import { inside } from "../folders";
import { readBranchFolders } from "../tabFolder";

const REFRESH_MS = 5000;
const SECTION_TITLE = "text-2xs font-medium tracking-wide text-muted-foreground uppercase";

/** Claude Code listens on random ports for its IDE bridge; its process is named after its version. */
const isAgentInternal = (command: string | null) =>
  command === "claude" || (command !== null && /^\d+\.\d+\.\d+$/.test(command));

function openUrl(url: string) {
  const api = readLocalApi();
  if (api) void api.shell.openExternal(url).catch(() => undefined);
  else window.open(url, "_blank", "noopener,noreferrer");
}

function RestoreRow(props: {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitTerminalTab;
}) {
  const { workspace, tab } = props;
  const [draft, setDraft] = useState(tab.restoreCommand ?? "");
  const save = () => {
    const command = draft.trim();
    if (command === (tab.restoreCommand ?? "")) return;
    readCodepitState().updateTab(workspace.id, tab.id, {
      restoreCommand: command === "" ? undefined : command,
    });
  };
  return (
    <li className="flex list-none flex-col gap-1">
      <span className="truncate text-xs text-sidebar-foreground">{tab.title}</span>
      <input
        aria-label={`Command to restart in ${tab.title}`}
        className="w-full rounded-md border border-border bg-transparent px-2 py-1 font-mono text-xs outline-none focus-visible:border-ring"
        placeholder="Nothing; e.g. pnpm dev"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </li>
  );
}

/** Every listening port on the host, under the workspace whose folder its process runs in. */
function HostPorts({ workspace }: { readonly workspace: CodepitWorkspace }) {
  const workspaces = useCodepitStore((state) => state.workspaces);
  const [result, setResult] = useState<CodepitListPortsResult | null>(null);
  const environmentId = workspace.environmentId;

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- polls the host's listening sockets while the panel is open
  useEffect(() => {
    let cancelled = false;
    const refresh = () =>
      void runAtomCommand(
        appAtomRegistry,
        codepitListPorts,
        { environmentId, input: {} },
        { reportFailure: false },
      ).then((next) => {
        if (!cancelled && next._tag === "Success") setResult(next.value);
      });
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [environmentId]);

  if (result === null) return <p className="text-xs text-muted-foreground">Looking for ports…</p>;
  if (!result.available) {
    return <p className="text-xs text-muted-foreground">Can't list ports here: {result.detail}</p>;
  }
  const owned = result.ports.filter((port) => port.pid !== null && !isAgentInternal(port.command));
  const groups = new Map<string, typeof owned>();
  const folders = workspaces.flatMap((candidate) => [
    { label: candidate.name, path: candidate.cwd },
    ...readBranchFolders(candidate).map(({ path, branch }) => ({
      label: branch === null ? candidate.name : `${candidate.name} · ${branch}`,
      path,
    })),
  ]);
  const isShown = (label: string) =>
    label === workspace.name || label.startsWith(`${workspace.name} · `);
  for (const port of owned) {
    const owner = folders
      .filter(({ path }) => port.cwd !== null && inside(port.cwd, path))
      .toSorted((left, right) => right.path.length - left.path.length)[0];
    const label = owner?.label ?? "Other processes";
    groups.set(label, [...(groups.get(label) ?? []), port]);
  }
  const ordered = [...groups.entries()].toSorted(
    ([left], [right]) =>
      Number(isShown(right)) - Number(isShown(left)) ||
      Number(left === "Other processes") - Number(right === "Other processes") ||
      left.localeCompare(right),
  );
  if (ordered.length === 0) {
    return <p className="text-xs text-muted-foreground">Nothing of yours is listening.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      {ordered.map(([label, ports]) => (
        <div key={label} className="flex flex-col gap-0.5">
          <span className="truncate text-xs font-medium text-sidebar-foreground">{label}</span>
          <ul className="flex flex-col">
            {ports.map((port) => (
              <li
                key={`${port.port}:${port.pid}`}
                className="group/port flex list-none items-center gap-2 rounded-md px-1.5 py-1 hover:bg-sidebar-row-hover/50"
              >
                <span className="w-12 shrink-0 font-mono text-xs text-sidebar-foreground">
                  :{port.port}
                </span>
                <span
                  className="min-w-0 flex-1 truncate text-2xs text-muted-foreground"
                  title={port.cwd ?? undefined}
                >
                  {port.command ?? "process"} · pid {port.pid}
                </span>
                <button
                  type="button"
                  aria-label={`Open port ${port.port} in the browser`}
                  title="Open in browser"
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground"
                  onClick={() => openUrl(`http://localhost:${port.port}`)}
                >
                  <ExternalLinkIcon className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Servers of this workspace, what restarts on launch, and every port on the host. */
export function ServersTool({ workspace }: { readonly workspace: CodepitWorkspace }) {
  const terminals = workspace.tabs.filter(
    (tab): tab is CodepitTerminalTab => tab.kind === "terminal",
  );
  const owners = new Set([
    terminalOwnerId(workspace),
    ...terminals.map((tab) => terminalOwnerId(workspace, tab)),
    ...workspace.tabs.flatMap((tab) => (tab.kind === "agent" ? [tab.threadId] : [])),
  ]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-2">
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>This workspace</h3>
        <p className="text-xs text-muted-foreground">
          Servers started from this workspace's terminals and agents show here while they run.
        </p>
        {[...owners].map((threadId) => (
          <ThreadServersPanel
            key={threadId}
            environmentId={workspace.environmentId}
            threadId={threadId}
          />
        ))}
      </section>
      {terminals.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className={SECTION_TITLE}>Restart on launch</h3>
          <p className="text-xs text-muted-foreground">
            When Codepit starts and a terminal's shell is idle, it runs that terminal's command
            again.
          </p>
          <ul className="flex flex-col gap-2">
            {terminals.map((tab) => (
              <RestoreRow
                key={`${tab.id}:${tab.restoreCommand ?? ""}`}
                workspace={workspace}
                tab={tab}
              />
            ))}
          </ul>
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE}>All ports on this machine</h3>
        <HostPorts workspace={workspace} />
      </section>
    </div>
  );
}
