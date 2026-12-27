import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { ThreadId } from "@codepit/contracts/baseSchemas";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentQuery } from "../state/query";
import { terminalEnvironment } from "../state/terminal";
import {
  readCodepitState,
  workspaceTerminalOwnerId,
  type CodepitTerminalTab,
  type CodepitWorkspace,
} from "./codepitStore";

/** Survives reloads of this window but not a new launch, so a reload never re-runs a command. */
const RESTORED_KEY = "codepit:codepit:restored";
const handled = new Set<string>();

function restoredThisLaunch(environmentId: string): boolean {
  return (
    handled.has(environmentId) ||
    window.sessionStorage.getItem(`${RESTORED_KEY}:${environmentId}`) !== null
  );
}

async function restoreTerminal(workspace: CodepitWorkspace, tab: CodepitTerminalTab) {
  const threadId = ThreadId.make(workspaceTerminalOwnerId(workspace.id));
  const opened = await runAtomCommand(
    appAtomRegistry,
    terminalEnvironment.open,
    {
      environmentId: workspace.environmentId,
      input: { threadId, terminalId: tab.terminalId, cwd: tab.cwd ?? workspace.cwd },
    },
    { reportFailure: false },
  );
  if (opened._tag !== "Success" || !tab.restoreCommand) return;
  await runAtomCommand(
    appAtomRegistry,
    terminalEnvironment.write,
    {
      environmentId: workspace.environmentId,
      input: { threadId, terminalId: tab.terminalId, data: `${tab.restoreCommand}\r` },
    },
    { reportFailure: false },
  );
}

function RestoreEnvironment(props: {
  readonly environmentId: EnvironmentId;
  readonly targets: ReadonlyArray<{ workspace: CodepitWorkspace; tab: CodepitTerminalTab }>;
}) {
  const { environmentId, targets } = props;
  const terminals = useEnvironmentQuery(
    terminalEnvironment.metadata({ environmentId, input: null }),
  ).data;

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- starts saved dev servers in server PTYs once per launch
  useEffect(() => {
    if (terminals === null || restoredThisLaunch(environmentId)) return;
    handled.add(environmentId);
    window.sessionStorage.setItem(`${RESTORED_KEY}:${environmentId}`, "1");
    for (const { workspace, tab } of targets) {
      const summary = terminals.find(
        (terminal) =>
          terminal.threadId === workspaceTerminalOwnerId(workspace.id) &&
          terminal.terminalId === tab.terminalId,
      );
      // A shell already running something (the server outlived this window) is left alone.
      if (summary?.hasRunningSubprocess) continue;
      void restoreTerminal(workspace, tab);
    }
  }, [environmentId, targets, terminals]);
  return null;
}

function launchTargets() {
  const byEnvironment = new Map<
    EnvironmentId,
    { workspace: CodepitWorkspace; tab: CodepitTerminalTab }[]
  >();
  for (const workspace of readCodepitState().workspaces) {
    if (workspace.archivedAt) continue;
    for (const tab of workspace.tabs) {
      if (tab.kind !== "terminal" || !tab.restoreCommand) continue;
      const list = byEnvironment.get(workspace.environmentId) ?? [];
      list.push({ workspace, tab });
      byEnvironment.set(workspace.environmentId, list);
    }
  }
  return [...byEnvironment.entries()].filter(
    ([environmentId]) => !restoredThisLaunch(environmentId),
  );
}

/**
 * Codepit: brings back the dev servers marked "restart on launch" after Codepit starts. Only
 * commands saved before this launch count; saving one later must not run it on the spot.
 */
export function CodepitSessionRestore() {
  const [targets] = useState(launchTargets);
  return targets.map(([environmentId, list]) => (
    <RestoreEnvironment key={environmentId} environmentId={environmentId} targets={list} />
  ));
}
