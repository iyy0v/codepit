import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import {
  codepitFolderChoice,
  type CodepitDockerContainer,
  type CodepitVpnState,
} from "@codepit/contracts/codepit";
import { type DatabaseConnection, projectDatabases } from "@codepit/contracts/codepitDatabase";
import { mailAccountOf, type MailState } from "@codepit/contracts/codepitMail";
import type { ServerProvider } from "@codepit/contracts/server";
import { remainingPercent } from "@codepit/shared/usageLimits";
import { limitsNotice } from "@codepit/shared/usageLimitsCopy";
import { useEffect, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useDiscoveredPortsState } from "../../portDiscoveryState";
import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentQuery, useEnvironmentQueryData } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import { codepitVpnLive } from "../codepitRpc";
import { terminalOwnerId, type CodepitToolId, type CodepitWorkspace } from "../codepitStore";
import type { BranchFolder } from "../tabFolder";
import { useDatabaseState, useWorkspaceFolders } from "../database/databaseClient";
import { useMailFolders, useMailState } from "../mail/mailClient";
import { isComposedIn, listContainers } from "./docker";

const DOCKER_REFRESH_MS = 15_000;

export interface ToolDot {
  readonly tone: "good" | "busy" | "bad" | "info" | "quiet";
  /** Said after the tool's name, so the colour is never the only sign. */
  readonly label: string;
}

const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? "" : "s"}`;

function vpnDot(state: CodepitVpnState | null, folder: string | null): ToolDot | null {
  if (state === null) return null;
  const asking = state.profiles.filter((profile) => profile.login !== null);
  if (asking.length > 0) {
    return { tone: "busy", label: `${asking.map(({ name }) => name).join(", ")} needs a login` };
  }
  if (folder === null) return null;
  const choice = codepitFolderChoice(state.folders, folder);
  const id = choice === undefined ? state.defaultProfileId : choice.profileId;
  const profile = state.profiles.find((candidate) => candidate.id === id);
  if (profile === undefined) return null;
  if (profile.status === "on") return { tone: "good", label: `${profile.name} connected` };
  if (profile.status === "connecting") return { tone: "busy", label: `${profile.name} connecting` };
  return { tone: "bad", label: `${profile.name} disconnected` };
}

/** Stopped by hand or by `docker stop`; any other code but 0 means it broke. */
const STOPPED_CODES = new Set([130, 137, 143]);

function dockerDot(containers: ReadonlyArray<CodepitDockerContainer>): ToolDot | null {
  const exitCode = ({ state, status }: CodepitDockerContainer) =>
    state === "exited" ? Number(/^Exited \((\d+)\)/.exec(status)?.[1] ?? 0) : 0;
  const crashed = containers.filter((container) => {
    const code = exitCode(container);
    return container.state === "dead" || (code !== 0 && !STOPPED_CODES.has(code));
  });
  if (crashed.length > 0)
    return { tone: "bad", label: `${count(crashed.length, "container")} crashed` };
  const running = containers.filter(({ state }) => state === "running").length;
  const unsettled = containers.filter(
    (container) =>
      container.state === "restarting" ||
      container.state === "paused" ||
      // Code 0 is a container that did its job, such as a migration.
      STOPPED_CODES.has(exitCode(container)),
  ).length;
  const restarting = containers.some(({ state }) => state === "restarting");
  if (unsettled > 0 && (running > 0 || restarting)) {
    return { tone: "busy", label: `${count(running, "container")} running, ${unsettled} not` };
  }
  return running > 0 ? { tone: "good", label: `${count(running, "container")} running` } : null;
}

function databaseDot(
  all: ReadonlyArray<DatabaseConnection>,
  own: ReadonlyArray<DatabaseConnection>,
): ToolDot | null {
  const names = (connections: ReadonlyArray<DatabaseConnection>) =>
    connections.map(({ name }) => name).join(", ");
  const asked = all.filter(({ requests }) => requests.length > 0);
  if (asked.length > 0) {
    return { tone: "busy", label: `an agent wants to change ${names(asked)}` };
  }
  const failed = own.filter(({ status }) => status === "failed");
  if (failed.length > 0) return { tone: "bad", label: `${names(failed)} not connected` };
  const on = own.filter(({ status }) => status === "on");
  return on.length > 0 ? { tone: "good", label: `${names(on)} connected` } : null;
}

function mailDot(state: MailState | null, folders: ReadonlyArray<string>): ToolDot | null {
  if (state === null) return null;
  const asked = state.accounts.filter(({ requests }) => requests.length > 0);
  if (asked.length > 0) {
    return {
      tone: "busy",
      label: `an agent wants to send from ${asked.map(({ address }) => address).join(", ")}`,
    };
  }
  const account = mailAccountOf(state, folders);
  if (account === null) return null;
  const { address, fresh, status } = account;
  if (status === "connecting") return { tone: "busy", label: `${address} connecting` };
  if (status !== "on") return { tone: "bad", label: `${address} not connected` };
  return fresh > 0
    ? { tone: "info", label: `${count(fresh, "new email")} in ${address}` }
    : { tone: "good", label: `${address} connected` };
}

function usageDot(providers: ReadonlyArray<ServerProvider>, now: number): ToolDot | null {
  const windows = providers.flatMap((provider) => {
    const limits = provider.usageLimits;
    if (!provider.enabled || !limits || limitsNotice(limits) !== null) return [];
    return limits.windows.flatMap((window) =>
      // A limit on some models says little about the others, and a passed reset is a new window.
      window.modelIds !== undefined ||
      (window.resetsAt !== undefined && Date.parse(window.resetsAt) <= now)
        ? []
        : [
            {
              name: provider.displayName ?? provider.driver,
              window,
              left: remainingPercent(window),
            },
          ],
    );
  });
  const lowest = windows.toSorted((a, b) => a.left - b.left)[0];
  if (lowest === undefined || lowest.left > 20) return null;
  return {
    tone: lowest.left <= 10 ? "bad" : "busy",
    label: `${lowest.name} ${lowest.window.label}, ${lowest.left}% left`,
  };
}

/** The workspace's Compose containers. Docker has nothing to subscribe to, so this asks. */
function useWorkspaceContainers(
  workspace: CodepitWorkspace | null,
): ReadonlyArray<CodepitDockerContainer> {
  const [found, setFound] = useState<{
    readonly key: string;
    readonly containers: ReadonlyArray<CodepitDockerContainer>;
  } | null>(null);
  const environmentId = workspace?.environmentId ?? null;
  const cwd = workspace?.cwd ?? null;
  const key = `${environmentId} ${cwd}`;
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- polls the host's docker daemon while the window shows
  useEffect(() => {
    if (environmentId === null || cwd === null) return;
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const list = await listContainers(environmentId);
      if (cancelled || list === null) return;
      setFound({ key, containers: list.containers.filter((each) => isComposedIn(each, cwd)) });
      // A machine without Docker isn't asked again until the workspace changes.
      if (!list.available) stop();
    };
    const timer = setInterval(() => void refresh(), DOCKER_REFRESH_MS);
    const onVisible = () => void refresh();
    const stop = () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    document.addEventListener("visibilitychange", onVisible);
    void refresh();
    return () => {
      cancelled = true;
      stop();
    };
  }, [environmentId, cwd, key]);
  return found?.key === key ? found.containers : [];
}

/** What each tool has to say about the shown workspace, when it has something to say. */
export function useToolDots(
  environmentId: EnvironmentId | null,
  workspace: CodepitWorkspace | null,
  folder: BranchFolder | null,
): Partial<Record<CodepitToolId, ToolDot | null>> {
  const vpn = useEnvironmentQueryData(
    environmentId === null ? null : codepitVpnLive({ environmentId, input: {} }),
  );
  const git = useEnvironmentQuery(
    workspace === null
      ? null
      : vcsEnvironment.status({
          environmentId: workspace.environmentId,
          input: { cwd: folder?.path ?? workspace.cwd },
        }),
  ).data;
  const { servers } = useDiscoveredPortsState(workspace?.environmentId ?? null);
  const containers = useWorkspaceContainers(workspace);
  const databases = useDatabaseState(environmentId)?.connections ?? [];
  const folders = useWorkspaceFolders(workspace);
  const mail = useMailState(environmentId);
  const mailFolders = useMailFolders(workspace);
  const providers = useEnvironmentProviders();
  const now = Date.parse(`${useNowMinute()}:00Z`);

  const owners = new Set<string>(
    workspace === null
      ? []
      : [
          terminalOwnerId(workspace),
          ...workspace.tabs.flatMap((tab) =>
            tab.kind === "terminal"
              ? [terminalOwnerId(workspace, tab)]
              : tab.kind === "agent"
                ? [tab.threadId]
                : [],
          ),
        ],
  );
  const running = servers.filter(
    ({ terminal, agent }) =>
      (terminal != null && owners.has(terminal.threadId)) ||
      (agent != null && owners.has(agent.threadId)),
  );
  const ahead = git?.aheadCount ?? 0;
  const behind = git?.behindCount ?? 0;

  return {
    vpn: vpnDot(vpn, workspace?.cwd ?? null),
    git: !git?.isRepo
      ? null
      : git.hasWorkingTreeChanges
        ? { tone: "busy", label: "uncommitted changes" }
        : ahead + behind > 0
          ? {
              tone: "info",
              label: [ahead > 0 ? `${ahead} to push` : "", behind > 0 ? `${behind} to pull` : ""]
                .filter(Boolean)
                .join(", "),
            }
          : null,
    servers:
      running.length > 0
        ? {
            tone: "good",
            label: `running on ${running.map(({ port }) => `:${port}`).join(", ")}`,
          }
        : null,
    docker: dockerDot(containers),
    databases: databaseDot(databases, projectDatabases(databases, folders)),
    email: mailDot(mail, mailFolders),
    usage: usageDot(environmentId === null ? [] : (providers.get(environmentId) ?? []), now),
    notes: workspace?.notes.trim() ? { tone: "quiet", label: "this workspace has notes" } : null,
  };
}
