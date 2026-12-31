import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseAgentRequest,
  DatabaseCandidate,
  DatabaseConnection,
  DatabaseSavedQuery,
} from "@codepit/contracts/codepitDatabase";
import { databaseForBranch, globalDatabases } from "@codepit/contracts/codepitDatabase";
import { useRouter } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArchiveIcon,
  BracesIcon,
  ChevronRightIcon,
  EllipsisIcon,
  EyeIcon,
  FileCodeIcon,
  GitBranchIcon,
  GitCompareIcon,
  KeyRoundIcon,
  LockIcon,
  LockOpenIcon,
  PlusIcon,
  RefreshCwIcon,
  Table2Icon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { showContextMenu } from "../contextMenu";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironmentQuery } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import type { BranchFolder } from "../tabFolder";
import { openDatabaseTab } from "../codepitNavigation";
import { databaseAct, databaseDiscover } from "../codepitRpc";
import {
  readCodepitState,
  useCodepitStore,
  type CodepitNotesScope,
  type CodepitWorkspace,
  type DatabaseView,
} from "../codepitStore";
import { ConnectionDialog, saveConnection } from "../database/ConnectionDialog";
import {
  actOnDatabase,
  failureText,
  showProblem,
  unlockWrites,
  useCatalog,
  useDatabaseState,
  useLoaded,
  useWorkspaceDatabases,
  useWritable,
} from "../database/databaseClient";
import { ENGINES } from "../database/databaseNames";
import { AddToChatContext, useAddToChat, useAddToWorkspaceChat } from "../database/databaseChat";
import { AddToChatButton, LabelBadge } from "../database/DatabaseParts";
import { pickQuery, pickRelation, pickSchema } from "../database/databaseReferences";
import { DatabaseQuestion } from "../database/DatabaseQuestion";
import { NewTable } from "../database/StructureView";

const ROW =
  "flex h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-xs text-sidebar-foreground/90 hover:bg-sidebar-row-hover [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

/** Says when an agent waits for an answer, wherever the user is. */
export function useDatabaseRequestToast(environmentId: EnvironmentId | null) {
  const state = useDatabaseState(environmentId);
  const names = (state?.connections ?? [])
    .filter(({ requests }) => requests.length > 0)
    .map(({ name }) => name)
    .join(", ");
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- a toast is raised by the server's state, not by an action here
  useEffect(() => {
    if (names === "" || readCodepitState().activeTool === "databases") return;
    const id = toastManager.add({
      type: "warning",
      title: `An agent wants to change ${names}`,
      actionProps: {
        children: "Look",
        onClick: () => {
          readCodepitState().setActiveTool("databases");
          toastManager.close(id);
        },
      },
    });
    return () => toastManager.close(id);
  }, [names]);
}

const DOT = {
  off: "bg-muted-foreground/40",
  connecting: "bg-warning",
  on: "bg-success",
  failed: "bg-destructive",
} as const;

function AgentRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly request: DatabaseAgentRequest;
}) {
  const { connection, request } = props;
  const [answered, setAnswered] = useState(false);
  const answer = async (allow: boolean) => {
    setAnswered(true);
    const done = await actOnDatabase(props.environmentId, {
      kind: "answer",
      id: connection.id,
      requestId: request.id,
      allow,
    });
    if (!done) setAnswered(false);
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/8 p-2 text-xs">
      <p>
        An agent wants to run this on <strong>{connection.name}</strong>
        {connection.label === "production" ? ", which is production" : ""}:
      </p>
      <pre className="max-h-60 overflow-auto rounded-sm bg-background p-2 font-mono whitespace-pre-wrap select-text">
        {request.text}
      </pre>
      {request.reason === "" ? null : (
        <p className="break-words text-muted-foreground">Its reason: {request.reason}</p>
      )}
      {request.risks.map((risk) => (
        <p key={risk} className="text-warning-foreground">
          {risk}
        </p>
      ))}
      <div className="flex gap-2">
        <Button
          size="xs"
          variant={request.risks.length > 0 ? "destructive" : "default"}
          disabled={answered}
          onClick={() => void answer(true)}
        >
          Run it
        </Button>
        <Button size="xs" variant="ghost" disabled={answered} onClick={() => void answer(false)}>
          Refuse
        </Button>
      </div>
    </div>
  );
}

function Contents(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly queries: ReadonlyArray<DatabaseSavedQuery>;
  readonly onOpen: (title: string, view: DatabaseView, text?: string) => void;
}) {
  const { connection, environmentId, onOpen } = props;
  const { engine } = connection.target;
  const { catalog, error, loading, reload } = useCatalog(environmentId, connection);
  const add = useAddToChat();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const relations = (catalog?.relations ?? []).filter(({ schema, name }) =>
    `${schema}.${name}`.toLowerCase().includes(search.toLowerCase()),
  );
  const schemas = [...new Set(relations.map(({ schema }) => schema))];
  const count = catalog?.relations.length ?? 0;

  return (
    <div className="flex flex-col gap-0.5 pb-2 pl-3">
      <button type="button" className={ROW} onClick={() => onOpen("Query", { kind: "query" })}>
        <FileCodeIcon /> New query
      </button>
      {props.queries.map((query) => (
        <div key={query.id} className="group/query flex items-center">
          <button
            type="button"
            className={ROW}
            title={query.text}
            onContextMenu={(event) => {
              if (add === null) return;
              void showContextMenu(event, [
                {
                  label: `Add ${query.name} to chat`,
                  run: () => add(pickQuery(query.text, query.name)),
                },
              ]);
            }}
            onClick={() => onOpen(query.name, { kind: "query", queryId: query.id }, query.text)}
          >
            <FileCodeIcon /> <span className="truncate">{query.name}</span>
          </button>
          <Button
            size="icon-micro"
            variant="ghost-destructive"
            aria-label={`Remove the query ${query.name}`}
            onClick={() =>
              void actOnDatabase(environmentId, {
                kind: "remove-query",
                id: connection.id,
                queryId: query.id,
              })
            }
          >
            <XIcon />
          </Button>
        </div>
      ))}
      {engine === "redis" ? (
        <button type="button" className={ROW} onClick={() => onOpen("Keys", { kind: "keys" })}>
          <KeyRoundIcon /> Keys
        </button>
      ) : null}
      {engine === "postgres" ? (
        <>
          <button
            type="button"
            className={ROW}
            onClick={() => onOpen("Diagram", { kind: "diagram" })}
          >
            <WorkflowIcon /> Diagram
          </button>
          <button
            type="button"
            className={ROW}
            onClick={() => onOpen("Compare", { kind: "compare" })}
          >
            <GitCompareIcon /> Compare
          </button>
        </>
      ) : null}
      <button
        type="button"
        className={ROW}
        onClick={() => onOpen("Activity", { kind: "activity" })}
      >
        <ActivityIcon /> Activity
      </button>
      <button type="button" className={ROW} onClick={() => onOpen("Backups", { kind: "backups" })}>
        <ArchiveIcon /> Backups
      </button>
      {error !== null ? (
        <p className="px-2 py-1 text-xs break-words text-destructive-foreground">{error}</p>
      ) : catalog === null ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">Loading…</p>
      ) : engine === "redis" ? null : (
        <>
          <div className="flex items-center gap-1 py-1 pl-2">
            {count > 8 ? (
              <Input
                size="sm"
                aria-label="Search tables"
                placeholder={`Search ${count} ${engine === "mongodb" ? "collections" : "tables"}`}
                value={search}
                onChange={(event) => setSearch(event.currentTarget.value)}
              />
            ) : (
              <span className="flex-1 text-2xs text-muted-foreground">
                {engine === "mongodb" ? "Collections" : "Tables"}
              </span>
            )}
            {engine === "postgres" ? (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="New table"
                onClick={() => setCreating(true)}
              >
                <PlusIcon />
              </Button>
            ) : null}
            {engine === "postgres" ? (
              <AddToChatButton
                label="Add the whole structure to chat"
                pick={() => pickSchema(catalog, connection.name, null)}
              />
            ) : null}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Load the list again"
              disabled={loading}
              onClick={reload}
            >
              <RefreshCwIcon />
            </Button>
          </div>
          {schemas.map((schema) => (
            <div key={schema} className="flex flex-col">
              {schemas.length > 1 || (schema !== "public" && engine === "postgres") ? (
                <span
                  className="px-2 pt-1 font-mono text-2xs text-muted-foreground"
                  onContextMenu={(event) => {
                    if (add === null) return;
                    void showContextMenu(event, [
                      {
                        label: `Add schema ${schema} to chat`,
                        run: () => add(pickSchema(catalog, connection.name, schema)),
                      },
                    ]);
                  }}
                >
                  {schema}
                </span>
              ) : null}
              {relations
                .filter((relation) => relation.schema === schema)
                .map((relation) => (
                  <button
                    key={relation.name}
                    type="button"
                    className={ROW}
                    onContextMenu={(event) => {
                      if (add === null || catalog === null) return;
                      void showContextMenu(event, [
                        {
                          label: `Add ${relation.name} to chat`,
                          run: () => add(pickRelation(catalog, relation)),
                        },
                      ]);
                    }}
                    onClick={() =>
                      onOpen(relation.name, {
                        kind: engine === "mongodb" ? "collection" : "table",
                        schema,
                        name: relation.name,
                      })
                    }
                  >
                    {engine === "mongodb" ? (
                      <BracesIcon />
                    ) : relation.kind === "table" ? (
                      <Table2Icon />
                    ) : (
                      <EyeIcon />
                    )}
                    <span className="min-w-0 flex-1 truncate font-mono">{relation.name}</span>
                    {relation.rows === null ? null : (
                      <span className="text-2xs text-muted-foreground tabular-nums">
                        {new Intl.NumberFormat("en", { notation: "compact" }).format(relation.rows)}
                      </span>
                    )}
                  </button>
                ))}
            </div>
          ))}
        </>
      )}
      {creating ? (
        <Dialog open onOpenChange={setCreating}>
          <DialogPopup className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>New table in {connection.name}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <NewTable
                environmentId={environmentId}
                connection={connection}
                onDone={(relation) => {
                  setCreating(false);
                  reload();
                  onOpen(relation.name, { kind: "table", ...relation });
                }}
              />
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Why a row is the one to work with on this branch, if it is. */
type BranchRole = "branch" | "default" | null;

/** What a row can do with the workspace's branch; null outside the Workspace tab. */
interface BranchActions {
  readonly folder: string;
  readonly branch: string | null;
  readonly role: BranchRole;
  readonly linkedHere: boolean;
  readonly isDefault: boolean;
}

const ROLE_TEXT = { branch: "This branch", default: "Default" } as const;

function ConnectionRow(props: {
  readonly environmentId: EnvironmentId;
  readonly workspace: CodepitWorkspace | null;
  readonly connection: DatabaseConnection;
  readonly queries: ReadonlyArray<DatabaseSavedQuery>;
  readonly folder: string | null;
  readonly branch: BranchActions | null;
}) {
  const { connection, environmentId, workspace } = props;
  const router = useRouter();
  const writable = useWritable(connection);
  const mayAct = useAtomValue(databaseAct.permissionAtom(environmentId));
  const [toggled, setOpen] = useState<boolean | null>(null);
  const open = toggled ?? connection.status === "on";
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const add = useAddToWorkspaceChat(workspace, connection);
  const act = (kind: "connect" | "disconnect" | "remove" | "lock") =>
    void actOnDatabase(environmentId, { kind, id: connection.id });
  const branch = props.branch;
  const role = branch?.role ?? null;
  return (
    <li className="flex list-none flex-col">
      <div className="flex items-center gap-1 rounded-md pr-1 hover:bg-sidebar-row-hover/50">
        <button
          type="button"
          aria-expanded={open}
          disabled={!mayAct}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-1 py-1.5 text-left"
          onClick={() => setOpen(!open)}
        >
          <ChevronRightIcon
            className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")}
          />
          <span className={cn("size-2 shrink-0 rounded-full", DOT[connection.status])} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm" dir="auto">
              {connection.name}
            </span>
            <span className="truncate text-2xs text-muted-foreground">
              {ENGINES[connection.target.engine]} · {connection.target.host}
              {connection.viaVpn ? " · VPN" : ""}
              {connection.target.ssh === null ? "" : " · SSH"}
            </span>
          </span>
        </button>
        {role === null ? null : (
          <Badge size="sm" variant={role === "branch" ? "info" : "outline"}>
            {ROLE_TEXT[role]}
          </Badge>
        )}
        {connection.label === "development" ? null : (
          <>
            <LabelBadge label={connection.label} />
            <Button
              size="icon-xs"
              variant={writable ? "ghost-warning" : "ghost-muted"}
              disabled={!mayAct}
              aria-label={writable ? "Writes are allowed. Lock them" : "Only reading. Allow writes"}
              title={writable ? "Writes are allowed. Lock them" : "Only reading. Allow writes"}
              onClick={() =>
                writable ? act("lock") : void unlockWrites(environmentId, connection)
              }
            >
              {writable ? <LockOpenIcon /> : <LockIcon />}
            </Button>
          </>
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={!mayAct}
                aria-label={`More for ${connection.name}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {connection.status === "on" || connection.status === "connecting" ? (
              <MenuItem
                onClick={() => {
                  setOpen(false);
                  act("disconnect");
                }}
              >
                Disconnect
              </MenuItem>
            ) : (
              <MenuItem onClick={() => act("connect")}>Connect</MenuItem>
            )}
            <MenuItem onClick={() => setEditing(true)}>Edit</MenuItem>
            {branch === null ? null : (
              <>
                <MenuSeparator />
                {branch.branch === null ? null : branch.linkedHere ? (
                  <MenuItem
                    onClick={() =>
                      void actOnDatabase(environmentId, {
                        kind: "unlink",
                        folder: branch.folder,
                        branch: branch.branch!,
                      })
                    }
                  >
                    Stop using on {branch.branch}
                  </MenuItem>
                ) : (
                  <MenuItem
                    onClick={() =>
                      void actOnDatabase(environmentId, {
                        kind: "link",
                        id: connection.id,
                        folder: branch.folder,
                        branch: branch.branch!,
                      })
                    }
                  >
                    Use on branch {branch.branch}
                  </MenuItem>
                )}
                {branch.isDefault ? (
                  <MenuItem
                    onClick={() =>
                      void actOnDatabase(environmentId, {
                        kind: "clear-default",
                        folder: branch.folder,
                      })
                    }
                  >
                    Clear the project default
                  </MenuItem>
                ) : (
                  <MenuItem
                    onClick={() =>
                      void actOnDatabase(environmentId, {
                        kind: "set-default",
                        id: connection.id,
                        folder: branch.folder,
                      })
                    }
                  >
                    Make the project default
                  </MenuItem>
                )}
              </>
            )}
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={() => setRemoving(true)}>
              Remove
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {connection.status === "failed" && connection.detail !== null && !open ? (
        <p className="px-2 pb-1.5 text-xs break-words text-muted-foreground">{connection.detail}</p>
      ) : null}
      {open ? (
        <AddToChatContext value={add}>
          <Contents
            environmentId={environmentId}
            connection={connection}
            queries={props.queries}
            onOpen={(title, view, text) => {
              if (workspace === null) {
                toastManager.add({
                  type: "info",
                  title: "Open a workspace first",
                  description: "Tables and queries open as tabs of a workspace.",
                });
                return;
              }
              openDatabaseTab(router, workspace, {
                connectionId: connection.id,
                title,
                view,
                ...(text === undefined ? {} : { text }),
              });
            }}
          />
        </AddToChatContext>
      ) : null}
      {editing ? (
        <ConnectionDialog
          environmentId={environmentId}
          folder={props.folder}
          connection={connection}
          onClose={() => setEditing(false)}
        />
      ) : null}
      {removing ? (
        <Dialog open onOpenChange={setRemoving}>
          <DialogPopup className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Remove {connection.name}?</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <p className="text-sm text-muted-foreground">
                Codepit forgets the connection with its saved queries, history and branch links. The
                database itself and its backups stay.
              </p>
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setRemoving(false)}>
                Keep
              </Button>
              <Button variant="destructive" onClick={() => act("remove")}>
                Remove
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
    </li>
  );
}

const sameSource = (candidate: DatabaseCandidate, connection: DatabaseConnection) =>
  JSON.stringify(candidate.source) === JSON.stringify(connection.source);

/**
 * Databases found by looking in `folder`. The project's own ones are offered for the
 * Workspace tab; the other containers on this machine for the Global tab, saved for every project.
 */
function Found(props: {
  readonly environmentId: EnvironmentId;
  readonly folder: string;
  readonly connections: ReadonlyArray<DatabaseConnection>;
  readonly scope: CodepitNotesScope;
}) {
  const { environmentId, folder, scope } = props;
  const mayDiscover = useAtomValue(databaseDiscover.permissionAtom(environmentId));
  const { data: found, reload } = useLoaded(
    `${environmentId} ${folder} ${mayDiscover}`,
    async () => {
      if (!mayDiscover) return [];
      const result = await runAtomCommand(
        appAtomRegistry,
        databaseDiscover,
        { environmentId, input: { folder } },
        { reportFailure: false },
      );
      if (result._tag === "Success") return result.value.candidates;
      showProblem("Could not look for databases", failureText(result.cause));
      return [];
    },
  );

  const shown = (found ?? []).filter(
    (candidate) =>
      candidate.here === (scope === "workspace") &&
      !props.connections.some((connection) => sameSource(candidate, connection)),
  );
  const row = (candidate: DatabaseCandidate) => (
    <li
      key={JSON.stringify(candidate.source)}
      className="flex list-none items-center gap-2 rounded-md px-2 py-1 hover:bg-sidebar-row-hover/50"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{candidate.name}</span>
        <span className="truncate text-2xs text-muted-foreground">
          {ENGINES[candidate.target.engine]} ·{" "}
          {candidate.source.kind === "env"
            ? `${candidate.source.path.slice(folder.length + 1)} · ${candidate.source.key}`
            : `Docker · ${candidate.target.host}:${candidate.target.port}`}
        </span>
      </span>
      {candidate.label === "development" ? null : <LabelBadge label={candidate.label} />}
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          void saveConnection(environmentId, {
            id: null,
            name: candidate.name.slice(0, 100),
            folder: scope === "workspace" ? folder : null,
            label: candidate.label,
            target: candidate.target,
            source: candidate.source,
            agents: "off",
            password: null,
          }).then((id) => id !== null && actOnDatabase(environmentId, { kind: "connect", id }))
        }
      >
        Add
      </Button>
    </li>
  );
  return (
    <section className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between px-2">
        <h3 className="text-xs font-medium text-muted-foreground">
          {scope === "workspace" ? "Found in this project" : "Other containers on this machine"}
        </h3>
        <Button size="icon-xs" variant="ghost-muted" aria-label="Look again" onClick={reload}>
          <RefreshCwIcon />
        </Button>
      </div>
      {found !== null && shown.length === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {scope === "global"
            ? "No other database container is running."
            : props.connections.length > 0
              ? "Nothing else in its .env files or containers."
              : "No database in its .env files or containers."}
        </p>
      ) : null}
      {shown.map(row)}
    </section>
  );
}

function ConnectionList(props: {
  readonly environmentId: EnvironmentId;
  readonly workspace: CodepitWorkspace | null;
  readonly connections: ReadonlyArray<DatabaseConnection>;
  readonly queries: ReadonlyArray<DatabaseSavedQuery>;
  readonly folder: string | null;
  readonly branchOf?: (connection: DatabaseConnection) => BranchActions;
}) {
  if (props.connections.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5">
      {props.connections.map((connection) => (
        <ConnectionRow
          key={connection.id}
          environmentId={props.environmentId}
          workspace={props.workspace}
          connection={connection}
          folder={props.folder}
          branch={props.branchOf?.(connection) ?? null}
          queries={props.queries.filter(({ connectionId }) => connectionId === connection.id)}
        />
      ))}
    </ul>
  );
}

function AddByHand(props: {
  readonly environmentId: EnvironmentId;
  readonly folder: string | null;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" className="self-start" onClick={() => setAdding(true)}>
        <PlusIcon /> Add by hand
      </Button>
      {adding ? (
        <ConnectionDialog
          environmentId={props.environmentId}
          folder={props.folder}
          connection={null}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  );
}

/** The workspace's project: its own connections, which one this branch uses, and its links. */
function WorkspaceDatabases(props: {
  readonly workspace: CodepitWorkspace;
  /** The shown tab's own branch folder; its branch picks the database. */
  readonly tabFolder: BranchFolder | null;
}) {
  const { workspace, tabFolder } = props;
  const { environmentId } = workspace;
  const { folder, folders, project, queries, state } = useWorkspaceDatabases(workspace);
  const status = useEnvironmentQuery(
    vcsEnvironment.status({
      environmentId,
      input: { cwd: tabFolder?.path ?? workspace.cwd, omitWorkingTreeFiles: true },
    }),
  );
  const branch = status.data?.refName ?? null;
  const connections = project ?? [];
  const choice = state === null ? null : databaseForBranch(state, connections, folders, branch);
  const chosen = choice?.connection ?? null;
  const links = (state?.links ?? []).filter((link) => link.folder === folder);
  const projectDefault = (state?.defaults ?? []).find((each) => each.folder === folder) ?? null;

  // Connect the branch's database when the branch changes, once: a later disconnect stays.
  const connected = useRef<string | null>(null);
  const chosenId = chosen?.id ?? null;
  const chosenOff = chosen?.status === "off";
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- checking out another branch happens outside Codepit; its database follows it
  useEffect(() => {
    if (chosenId === null) return;
    const key = `${branch ?? ""} ${chosenId}`;
    if (connected.current === key) return;
    connected.current = key;
    if (chosenOff) void actOnDatabase(environmentId, { kind: "connect", id: chosenId });
  }, [branch, chosenId, chosenOff, environmentId]);

  if (project === null) {
    return <p className="px-1 text-xs text-muted-foreground">Loading…</p>;
  }
  const ordered =
    chosen === null ? connections : [chosen, ...connections.filter(({ id }) => id !== chosen.id)];
  const nameOf = (id: string) => connections.find((each) => each.id === id)?.name;
  return (
    <>
      {connections.length > 0 ? (
        <p className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-muted-foreground">
          <GitBranchIcon className="size-3.5 shrink-0" />
          {branch === null ? (
            <span className="truncate">
              {chosen === null ? (
                "No branch checked out"
              ) : (
                <>
                  Default: <strong>{chosen.name}</strong>
                </>
              )}
            </span>
          ) : chosen === null ? (
            <span className="truncate">
              No database linked to <code className="font-mono">{branch}</code>
            </span>
          ) : (
            <span className="truncate">
              <code className="font-mono">{branch}</code> uses <strong>{chosen.name}</strong>
              {choice?.reason === "default" ? ", the project default" : ""}
            </span>
          )}
        </p>
      ) : null}
      <ConnectionList
        environmentId={environmentId}
        workspace={workspace}
        connections={ordered}
        queries={queries}
        folder={folder}
        branchOf={(connection) => ({
          folder,
          branch,
          role: connection.id === chosen?.id ? (choice?.reason ?? null) : null,
          linkedHere: links.some(
            (link) => link.branch === branch && link.connectionId === connection.id,
          ),
          isDefault: projectDefault?.connectionId === connection.id,
        })}
      />
      {links.length > 0 ? (
        <section className="flex flex-col gap-0.5">
          <h3 className="px-2 text-xs font-medium text-muted-foreground">Branch links</h3>
          {links.map((link) => (
            <div
              key={link.branch}
              className="flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs hover:bg-sidebar-row-hover/50"
            >
              <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <code
                className={cn(
                  "min-w-0 truncate font-mono",
                  link.branch === branch && "font-semibold",
                )}
              >
                {link.branch}
              </code>
              <span className="text-muted-foreground">→</span>
              <span className="min-w-0 flex-1 truncate">
                {nameOf(link.connectionId) ?? "a removed connection"}
              </span>
              <Button
                size="icon-micro"
                variant="ghost-destructive"
                aria-label={`Stop using ${nameOf(link.connectionId) ?? "it"} on ${link.branch}`}
                onClick={() =>
                  void actOnDatabase(environmentId, {
                    kind: "unlink",
                    folder,
                    branch: link.branch,
                  })
                }
              >
                <XIcon />
              </Button>
            </div>
          ))}
        </section>
      ) : null}
      <Found
        key={folder}
        environmentId={environmentId}
        folder={folder}
        connections={connections}
        scope="workspace"
      />
      <AddByHand environmentId={environmentId} folder={folder} />
    </>
  );
}

/** Connections saved for every project, usable from any workspace. */
function GlobalDatabases(props: {
  readonly environmentId: EnvironmentId;
  readonly workspace: CodepitWorkspace | null;
}) {
  const { environmentId, workspace } = props;
  const state = useDatabaseState(environmentId);
  if (state === null) return <p className="px-1 text-xs text-muted-foreground">Loading…</p>;
  const connections = globalDatabases(state.connections);
  return (
    <>
      {connections.length === 0 ? (
        <p className="px-2 text-xs text-muted-foreground">
          Databases added here are there in every workspace, apart from each project's own.
        </p>
      ) : null}
      <ConnectionList
        environmentId={environmentId}
        workspace={workspace}
        connections={connections}
        queries={state.queries}
        folder={null}
      />
      {workspace === null ? null : (
        <Found
          key={workspace.cwd}
          environmentId={environmentId}
          folder={workspace.cwd}
          connections={state.connections}
          scope="global"
        />
      )}
      <AddByHand environmentId={environmentId} folder={null} />
    </>
  );
}

export function DatabasesTool(props: {
  readonly workspace: CodepitWorkspace | null;
  readonly folder: BranchFolder | null;
  readonly environmentId: EnvironmentId;
}) {
  const { workspace } = props;
  const environmentId = workspace?.environmentId ?? props.environmentId;
  const everything = useDatabaseState(environmentId);
  const picked = useCodepitStore((state) => state.databasesScope);
  // Without a workspace there are only the global databases; the pick is kept for later.
  const scope = workspace ? picked : "global";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2">
      <ToggleGroup
        aria-label="Databases shown"
        className="w-full shrink-0"
        value={[scope]}
        onValueChange={(value) => {
          const next = value[0];
          if (next === "global" || next === "workspace") {
            readCodepitState().setDatabasesScope(next);
          }
        }}
      >
        <ToggleGroupItem className="min-w-0 flex-1" value="global">
          Global
        </ToggleGroupItem>
        <ToggleGroupItem className="min-w-0 flex-1" value="workspace" disabled={!workspace}>
          <span className="truncate" dir="auto">
            {workspace?.name ?? "Workspace"}
          </span>
        </ToggleGroupItem>
      </ToggleGroup>
      {(everything?.connections ?? []).flatMap((connection) =>
        connection.requests.map((request) => (
          <AgentRequest
            key={request.id}
            environmentId={environmentId}
            connection={connection}
            request={request}
          />
        )),
      )}
      {scope === "workspace" && workspace ? (
        <WorkspaceDatabases workspace={workspace} tabFolder={props.folder} />
      ) : (
        <GlobalDatabases environmentId={environmentId} workspace={workspace} />
      )}
      <DatabaseQuestion />
    </div>
  );
}
