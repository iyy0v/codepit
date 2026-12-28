import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import {
  DATABASE_LOCKED,
  DATABASE_UNLOCK_MINUTES,
  type DatabaseActInput,
  type DatabaseAnswer,
  type DatabaseCall,
  type DatabaseCatalog,
  type DatabaseConnection,
  globalDatabases,
  projectDatabases,
  type DatabaseState,
} from "@codepit/contracts/codepitDatabase";
import { scopeProjectRef } from "@codepit/client-runtime/environment";
import * as Cause from "effect/Cause";
import { useEffect, useState } from "react";
import { create } from "zustand";

import { toastManager } from "../../components/ui/toast";
import { useStableCallback } from "../../hooks/useStableCallback";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProject } from "../../state/entities";
import { useEnvironmentQueryData } from "../../state/query";
import { databaseAct, databaseCall, databaseLive } from "../codepitRpc";
import { useCodepitStore, type CodepitWorkspace } from "../codepitStore";

export type AnswerOf<Op extends DatabaseAnswer["op"]> = Extract<DatabaseAnswer, { op: Op }>;

export function failureText(cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  if (typeof error === "object" && error !== null && "detail" in error) {
    if (typeof error.detail === "string") return error.detail;
  }
  return error instanceof Error ? error.message : "The request failed.";
}

export const showProblem = (title: string, description: string) =>
  toastManager.add({ type: "error", title, description });

export function useDatabaseState(environmentId: EnvironmentId | null): DatabaseState | null {
  return useEnvironmentQueryData(
    environmentId === null ? null : databaseLive({ environmentId, input: {} }),
  );
}

/** A worktree lies outside its project, but works with the same databases. */
export function useWorkspaceFolders(workspace: CodepitWorkspace | null): ReadonlyArray<string> {
  const project = useProject(
    workspace === null || workspace.projectId === null
      ? null
      : scopeProjectRef(workspace.environmentId, workspace.projectId),
  );
  if (workspace === null) return [];
  return project === null || project.workspaceRoot === workspace.cwd
    ? [workspace.cwd]
    : [project.workspaceRoot, workspace.cwd];
}

/**
 * A workspace's databases. `folder` is its project's root, where links and new ones are saved;
 * `project` holds the project's own connections and `global` the ones every project shares.
 */
export function useWorkspaceDatabases(workspace: CodepitWorkspace) {
  const state = useDatabaseState(workspace.environmentId);
  const folders = useWorkspaceFolders(workspace);
  return {
    state,
    folder: folders[0]!,
    folders,
    queries: state?.queries ?? [],
    project: state === null ? null : projectDatabases(state.connections, folders),
    global: state === null ? null : globalDatabases(state.connections),
  };
}

export async function actOnDatabase(environmentId: EnvironmentId, input: DatabaseActInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    databaseAct,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Success") return true;
  showProblem("Could not change the connection", failureText(result.cause));
  return false;
}

/** What the user has to agree to; `resolve` gets what they typed, or null when they back out. */
interface Question {
  readonly connection: DatabaseConnection;
  readonly title: string;
  readonly risks: ReadonlyArray<string>;
  readonly action: string;
  readonly resolve: (typed: string | null) => void;
}
export const useDatabaseQuestion = create<{ readonly question: Question | null }>(() => ({
  question: null,
}));

export function askUser(question: Omit<Question, "resolve">): Promise<string | null> {
  useDatabaseQuestion.getState().question?.resolve(null);
  return new Promise((resolve) => {
    useDatabaseQuestion.setState({
      question: {
        ...question,
        resolve: (typed) => {
          useDatabaseQuestion.setState({ question: null });
          resolve(typed);
        },
      },
    });
  });
}

// oxlint-disable-next-line effecttsgo/extends-native-error -- thrown and caught in plain promises
class DatabaseCallError extends Error {}

/** Asks the database; null when the user backs out of something risky. */
export async function callDatabase(
  environmentId: EnvironmentId,
  connection: DatabaseConnection,
  call: DatabaseCall,
): Promise<Exclude<DatabaseAnswer, { op: "confirm" }> | null> {
  const send = async (
    confirm: string | null,
    mayUnlock: boolean,
  ): Promise<DatabaseAnswer | null> => {
    const result = await runAtomCommand(
      appAtomRegistry,
      databaseCall,
      { environmentId, input: { id: connection.id, call, confirm } },
      { reportFailure: false },
    );
    if (result._tag === "Success") return result.value;
    const message = failureText(result.cause);
    if (message !== DATABASE_LOCKED || !mayUnlock) throw new DatabaseCallError(message);
    return (await unlockWrites(environmentId, connection)) ? send(confirm, false) : null;
  };
  const answer = await send(null, true);
  if (answer?.op !== "confirm") return answer;
  const typed = await askUser({
    connection,
    title: "Run this anyway?",
    risks: answer.risks,
    action: "Run it",
  });
  if (typed === null) return null;
  const confirmed = await send(typed, true);
  return confirmed?.op === "confirm" ? null : confirmed;
}

/** For calls that answer with their own kind. */
export async function askDatabase<Op extends DatabaseCall["op"] & DatabaseAnswer["op"]>(
  environmentId: EnvironmentId,
  connection: DatabaseConnection,
  call: Extract<DatabaseCall, { op: Op }>,
): Promise<AnswerOf<Op>> {
  const asked = call as DatabaseCall;
  const answer = await callDatabase(environmentId, connection, asked);
  if (answer?.op !== asked.op) throw new DatabaseCallError("The database gave no answer.");
  return answer as AnswerOf<Op>;
}

const isWritable = ({ writableUntil }: DatabaseConnection, now: number) =>
  writableUntil === null || writableUntil > now;

/** Whether writes are allowed right now; an unlock runs out by itself. */
export function useWritable(connection: DatabaseConnection): boolean {
  const { writableUntil } = connection;
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- time passes outside React
  useEffect(() => {
    if (writableUntil === null || writableUntil === 0) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, writableUntil - Date.now()) + 50,
    );
    return () => clearTimeout(timer);
  }, [writableUntil]);
  return isWritable(connection, now);
}

export async function unlockWrites(environmentId: EnvironmentId, connection: DatabaseConnection) {
  const typed = await askUser({
    connection,
    title: `Allow writes on ${connection.name}?`,
    risks: [
      `For ${DATABASE_UNLOCK_MINUTES} minutes, what you run or edit here changes its real data.`,
    ],
    action: "Allow writes",
  });
  if (typed === null) return false;
  return actOnDatabase(environmentId, { kind: "unlock", id: connection.id, typed });
}

/** Runs once each time the tab is shown. */
export function useWhenShown(run: () => void) {
  const stable = useStableCallback(run);
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- a tab loads itself when it opens
  useEffect(() => stable(), [stable]);
}

/** Loads again whenever the key changes. */
export function useLoaded<T>(key: string, load: () => Promise<T>) {
  const [round, setRound] = useState(0);
  const wanted = `${round} ${key}`;
  const [state, setState] = useState<{
    readonly wanted: string;
    readonly key: string;
    readonly data: T | null;
    readonly error: string | null;
  }>({ wanted: "", key: "", data: null, error: null });
  const latest = useStableCallback((asked: string, isCurrent: () => boolean) => {
    load().then(
      (data) => isCurrent() && setState({ wanted: asked, key, data, error: null }),
      (error: unknown) =>
        isCurrent() &&
        setState({
          wanted: asked,
          key,
          data: null,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
  });
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- asks the database, which lives outside React
  useEffect(() => {
    let current = true;
    latest(wanted, () => current);
    return () => {
      current = false;
    };
  }, [wanted, latest]);
  return {
    key: state.key,
    data: state.data,
    error: state.error,
    loading: state.wanted !== wanted,
    reload: () => setRound((before) => before + 1),
  };
}

const useCatalogs = create<Readonly<Record<string, DatabaseCatalog>>>(() => ({}));
/** What a connection has; shared by everything that shows it. */
export function useCatalog(environmentId: EnvironmentId, connection: DatabaseConnection) {
  const catalog = useCatalogs((all) => all[connection.id]) ?? null;
  const loaded = useLoaded(
    // A connection that changed leads to another database.
    `${connection.id} ${JSON.stringify(connection.target)}`,
    () => loadCatalog(environmentId, connection),
  );
  return { catalog, error: loaded.error, loading: loaded.loading, reload: loaded.reload };
}
/** Those already known; the ones of open connections load by themselves. */
export function useLoadedCatalogs(
  environmentId: EnvironmentId,
  connections: ReadonlyArray<DatabaseConnection>,
) {
  const catalogs = useCatalogs();
  const missing = connections.find(({ id, status }) => status === "on" && !(id in catalogs));
  useLoaded(missing?.id ?? "", async () => {
    if (missing !== undefined) await loadCatalog(environmentId, missing);
  });
  return catalogs;
}
export async function loadCatalog(environmentId: EnvironmentId, connection: DatabaseConnection) {
  const { catalog } = await askDatabase<"catalog">(environmentId, connection, { op: "catalog" });
  useCatalogs.setState({ [connection.id]: catalog });
  return catalog;
}

/**
 * What a tab holds that isn't worth saving: results, unsaved edits, filters. It outlives the tab's
 * component, which goes away whenever another tab is shown.
 */
const useTabStates = create<Readonly<Record<string, Readonly<Record<string, unknown>>>>>(
  () => ({}),
);
const endings = new Map<string, () => void>();

export function useTabState<T>(
  tabId: string,
  key: string,
  initial: T,
): readonly [T, (next: T | ((before: T) => T)) => void] {
  const value = useTabStates((all) => all[tabId]?.[key]) as T | undefined;
  const set = (next: T | ((before: T) => T)) =>
    useTabStates.setState((all) => {
      const tab = all[tabId] ?? {};
      const before = key in tab ? (tab[key] as T) : initial;
      const after = typeof next === "function" ? (next as (before: T) => T)(before) : next;
      return { [tabId]: { ...tab, [key]: after } };
    });
  return [value === undefined ? initial : value, set];
}

/** Runs once the tab is closed. */
export function onTabClosed(tabId: string, end: () => void) {
  endings.set(tabId, end);
}

useCodepitStore.subscribe((state, previous) => {
  if (state.workspaces === previous.workspaces) return;
  const open = new Set(state.workspaces.flatMap(({ tabs }) => tabs.map(({ id }) => id)));
  const held = useTabStates.getState();
  const kept = Object.entries(held).filter(([id]) => open.has(id));
  if (kept.length < Object.keys(held).length) {
    useTabStates.setState(Object.fromEntries(kept), true);
  }
  for (const [id, end] of endings) {
    if (open.has(id)) continue;
    endings.delete(id);
    end();
  }
});
