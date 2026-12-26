import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { agentSessionImport } from "../state/agentSessions";
import { readProjects } from "../state/entities";
import { readEnvironmentProviders } from "../state/environments";
import { projectEnvironment } from "../state/projects";
import { cockpitReadHerdrSession } from "./cockpitRpc";
import {
  readCockpitState,
  type CockpitTab,
  type CockpitTerminalTab,
  type CockpitWorkspace,
} from "./cockpitStore";

interface HerdrPane {
  readonly cwd: string;
  readonly claudeSessionId: string | null;
}

interface HerdrTab {
  readonly name: string | null;
  readonly panes: ReadonlyArray<HerdrPane>;
}

interface HerdrSpace {
  readonly id: string;
  readonly name: string;
  readonly cwd: string;
  readonly activeTab: number;
  readonly tabs: ReadonlyArray<HerdrTab>;
}

export interface HerdrImportReport {
  readonly found: boolean;
  /** The session file could not be read, for example before the connection is ready. */
  readonly readFailed?: boolean;
  readonly workspaces: number;
  readonly agents: number;
  readonly terminals: number;
  readonly problems: ReadonlyArray<string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

/** Pane ids in reading order: a split's first side comes before its second. */
function layoutPaneIds(layout: unknown): ReadonlyArray<string> {
  if (!isRecord(layout)) return [];
  if (typeof layout.Pane === "number") return [String(layout.Pane)];
  if (isRecord(layout.Split)) {
    return [...layoutPaneIds(layout.Split.first), ...layoutPaneIds(layout.Split.second)];
  }
  return [];
}

function parsePane(value: unknown): HerdrPane | null {
  if (!isRecord(value)) return null;
  const cwd = text(value.cwd);
  if (cwd === null) return null;
  const session = isRecord(value.agent_session) ? value.agent_session : null;
  const claudeSessionId =
    session !== null && session.agent === "claude" && session.kind === "id"
      ? text(session.value)
      : null;
  return { cwd, claudeSessionId };
}

function parseTab(value: unknown): HerdrTab | null {
  if (!isRecord(value) || !isRecord(value.panes)) return null;
  const panesById = value.panes;
  const ordered = layoutPaneIds(value.layout);
  const ids = ordered.length > 0 ? ordered : Object.keys(panesById);
  const panes = ids.flatMap((id) => {
    const pane = parsePane(panesById[id]);
    return pane === null ? [] : [pane];
  });
  return panes.length === 0 ? null : { name: text(value.custom_name), panes };
}

export function parseHerdrSession(content: string): ReadonlyArray<HerdrSpace> {
  const data: unknown = JSON.parse(content);
  if (!isRecord(data) || !Array.isArray(data.workspaces)) return [];
  return data.workspaces.flatMap((value: unknown): HerdrSpace[] => {
    if (!isRecord(value) || !Array.isArray(value.tabs)) return [];
    const id = text(value.id);
    const cwd = text(value.identity_cwd);
    if (id === null || cwd === null) return [];
    const tabs = value.tabs.flatMap((tab: unknown) => {
      const parsed = parseTab(tab);
      return parsed === null ? [] : [parsed];
    });
    if (tabs.length === 0) return [];
    return [
      {
        id,
        cwd,
        tabs,
        name: text(value.custom_name) ?? baseName(cwd),
        activeTab: typeof value.active_tab === "number" ? value.active_tab : 0,
      },
    ];
  });
}

/** The thread id the server gives an imported Claude session (see AgentSessionImporter). */
const importedThreadId = (instanceId: string, sessionId: string) =>
  ThreadId.make(`import:${instanceId}:${sessionId}`);

/**
 * Brings herdr's spaces in as workspaces: each pane becomes a tab, and each Claude pane
 * becomes an agent tab on its imported conversation. Spaces imported before are skipped.
 */
export async function importHerdrSession(environmentId: EnvironmentId): Promise<HerdrImportReport> {
  const problems: string[] = [];
  const read = await runAtomCommand(
    appAtomRegistry,
    cockpitReadHerdrSession,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  if (read._tag !== "Success") {
    return {
      found: false,
      workspaces: 0,
      agents: 0,
      terminals: 0,
      problems: ["Could not read the herdr session."],
    };
  }
  if (read.value.content === null) {
    return { found: false, workspaces: 0, agents: 0, terminals: 0, problems: [] };
  }

  let spaces: ReadonlyArray<HerdrSpace>;
  try {
    spaces = parseHerdrSession(read.value.content);
  } catch {
    return {
      found: true,
      workspaces: 0,
      agents: 0,
      terminals: 0,
      problems: [`${read.value.path} is not valid JSON.`],
    };
  }

  const imported = new Set(readCockpitState().workspaces.map((workspace) => workspace.origin));
  const pending = spaces.filter((space) => !imported.has(`herdr:${space.id}`));
  const claude = (readEnvironmentProviders(environmentId) ?? []).find(
    (provider) => provider.driver === "claudeAgent",
  );
  if (
    claude === undefined &&
    pending.some((space) =>
      space.tabs.some((tab) => tab.panes.some((pane) => pane.claudeSessionId)),
    )
  ) {
    problems.push("Claude isn't set up in this environment, so agent panes open as terminals.");
  }

  const projectIds = new Map<string, ProjectId | null>();
  const ensureProject = async (cwd: string): Promise<ProjectId | null> => {
    const known = projectIds.get(cwd);
    if (known !== undefined) return known;
    const existing = findProjectByPath(
      readProjects().filter((project) => project.environmentId === environmentId),
      cwd,
    );
    let projectId: ProjectId | null = existing?.id ?? null;
    if (projectId === null) {
      const nextId = ProjectId.make(randomUUID());
      const created = await runAtomCommand(
        appAtomRegistry,
        projectEnvironment.create,
        {
          environmentId,
          input: {
            projectId: nextId,
            commandId: CommandId.make(`cockpit:herdr:project:${nextId}`),
            title: baseName(cwd),
            workspaceRoot: cwd,
            createWorkspaceRootIfMissing: false,
            defaultModelSelection: null,
          },
        },
        { reportFailure: false },
      );
      if (created._tag === "Success") projectId = nextId;
      else problems.push(`Could not add ${cwd} as a project.`);
    }
    projectIds.set(cwd, projectId);
    return projectId;
  };

  const historyImported = new Map<string, boolean>();
  const importHistory = async (cwd: string): Promise<boolean> => {
    const known = historyImported.get(cwd);
    if (known !== undefined) return known;
    const projectId = await ensureProject(cwd);
    let ok = false;
    if (projectId !== null) {
      const result = await runAtomCommand(
        appAtomRegistry,
        agentSessionImport,
        { environmentId, input: { projectId, expectedWorkspaceRoot: cwd } },
        { reportFailure: false },
      );
      ok = result._tag === "Success";
      if (!ok) problems.push(`Could not import the Claude history of ${cwd}.`);
    }
    historyImported.set(cwd, ok);
    return ok;
  };

  let agents = 0;
  let terminals = 0;
  for (const space of pending) {
    const projectId = await ensureProject(space.cwd);
    const tabs: CockpitTab[] = [];
    let splitTabId: string | null = null;
    let activeTabId: string | null = null;
    for (const [tabIndex, herdrTab] of space.tabs.entries()) {
      const added: CockpitTab[] = [];
      for (const [paneIndex, pane] of herdrTab.panes.entries()) {
        if (
          claude !== undefined &&
          pane.claudeSessionId !== null &&
          (await importHistory(pane.cwd))
        ) {
          added.push({
            id: randomUUID(),
            kind: "agent",
            environmentId,
            threadId: importedThreadId(claude.instanceId, pane.claudeSessionId),
            draftId: null,
          });
          agents += 1;
          continue;
        }
        const base = herdrTab.name ?? (pane.cwd === space.cwd ? "Terminal" : baseName(pane.cwd));
        added.push({
          id: randomUUID(),
          kind: "terminal",
          terminalId: `term-${randomUUID().slice(0, 8)}`,
          title: herdrTab.name !== null && paneIndex > 0 ? `${base} ${paneIndex + 1}` : base,
          cwd: pane.cwd === space.cwd ? undefined : pane.cwd,
        } satisfies CockpitTerminalTab);
        terminals += 1;
      }
      // herdr shows a split tab's panes side by side; the cockpit splits a terminal beside a tab.
      if (splitTabId === null && added.length > 1) {
        splitTabId = added.slice(1).find((tab) => tab.kind === "terminal")?.id ?? null;
      }
      if (tabIndex === space.activeTab) activeTabId = added[0]?.id ?? null;
      tabs.push(...added);
    }
    const workspace: CockpitWorkspace = {
      id: randomUUID(),
      name: space.name,
      topicId: null,
      environmentId,
      projectId,
      cwd: space.cwd,
      tabs,
      activeTabId: activeTabId ?? tabs[0]?.id ?? null,
      splitTabId,
      notes: "",
      createdAt: new Date().toISOString(),
      origin: `herdr:${space.id}`,
    };
    readCockpitState().importWorkspace(workspace);
  }

  return { found: true, workspaces: pending.length, agents, terminals, problems };
}
