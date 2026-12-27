import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseAgentRequest,
  DatabaseCandidate,
  DatabaseConnection,
  DatabaseSavedQuery,
} from "@codepit/contracts/codepitDatabase";
import { useRouter } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArchiveIcon,
  BracesIcon,
  ChevronRightIcon,
  EllipsisIcon,
  EyeIcon,
  FileCodeIcon,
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
import { useEffect, useState } from "react";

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
import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { openDatabaseTab } from "../codepitNavigation";
import { databaseAct, databaseDiscover } from "../codepitRpc";
import { readCodepitState, type CodepitWorkspace, type DatabaseView } from "../codepitStore";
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
import {
  AddToChatContext,
  showDatabaseMenu,
  useAddToChat,
  useAddToWorkspaceChat,
} from "../database/databaseChat";
import { AddToChatButton, LabelBadge } from "../database/DatabaseParts";
import { pickQuery, pickRelation, pickSchema } from "../database/databaseReferences";
import { DatabaseQuestion } from "../database/DatabaseQuestion";
import { NewTable } from "../database/StructureView";

const ROW =
  "flex h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-xs text-sidebar-foreground/90 hover:bg-sidebar-row-hover [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

/** Says when an agent waits for an answer, wherever the user is; true while one does. */
export function useDatabaseRequestToast(environmentId: EnvironmentId | null): boolean {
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
  return names !== "";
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
              void showDatabaseMenu(event, [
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
                    void showDatabaseMenu(event, [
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
                      void showDatabaseMenu(event, [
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

function ConnectionRow(props: {
  readonly workspace: CodepitWorkspace;
  readonly connection: DatabaseConnection;
  readonly queries: ReadonlyArray<DatabaseSavedQuery>;
  readonly folder: string;
}) {
  const { connection, workspace } = props;
  const { environmentId } = workspace;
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
            onOpen={(title, view, text) =>
              openDatabaseTab(router, workspace, {
                connectionId: connection.id,
                title,
                view,
                ...(text === undefined ? {} : { text }),
              })
            }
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
                Codepit forgets the connection with its saved queries and history. The database
                itself and its backups stay.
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

function Found(props: {
  readonly environmentId: EnvironmentId;
  readonly folder: string;
  readonly connections: ReadonlyArray<DatabaseConnection>;
}) {
  const { environmentId, folder } = props;
  const mayDiscover = useAtomValue(databaseDiscover.permissionAtom(environmentId));
  const [others, setOthers] = useState(false);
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

  const left = (found ?? []).filter(
    (candidate) => !props.connections.some((connection) => sameSource(candidate, connection)),
  );
  const here = left.filter((candidate) => candidate.here);
  const elsewhere = left.filter((candidate) => !candidate.here);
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
            folder,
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
        <h3 className="text-xs font-medium text-muted-foreground">Found in this project</h3>
        <Button size="icon-xs" variant="ghost-muted" aria-label="Look again" onClick={reload}>
          <RefreshCwIcon />
        </Button>
      </div>
      {found !== null && here.length === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {props.connections.length > 0
            ? "Nothing else in its .env files or containers."
            : "No database in its .env files or containers."}
        </p>
      ) : null}
      {here.map(row)}
      {elsewhere.length > 0 ? (
        <>
          <Button
            size="xs"
            variant="ghost"
            className="self-start"
            aria-expanded={others}
            onClick={() => setOthers(!others)}
          >
            {others ? "Hide" : "Show"} {elsewhere.length} other{" "}
            {elsewhere.length === 1 ? "container" : "containers"} on this machine
          </Button>
          {others ? elsewhere.map(row) : null}
        </>
      ) : null}
    </section>
  );
}

export function DatabasesTool({ workspace }: { readonly workspace: CodepitWorkspace }) {
  const { connections, folder, queries } = useWorkspaceDatabases(workspace);
  const everything = useDatabaseState(workspace.environmentId);
  const [adding, setAdding] = useState(false);
  if (connections === null) {
    return <p className="px-3 py-2 text-xs text-muted-foreground">Loading…</p>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2">
      {(everything?.connections ?? []).flatMap((connection) =>
        connection.requests.map((request) => (
          <AgentRequest
            key={request.id}
            environmentId={workspace.environmentId}
            connection={connection}
            request={request}
          />
        )),
      )}
      {connections.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {connections.map((connection) => (
            <ConnectionRow
              key={connection.id}
              workspace={workspace}
              connection={connection}
              folder={folder}
              queries={queries.filter(({ connectionId }) => connectionId === connection.id)}
            />
          ))}
        </ul>
      ) : null}
      <Found
        key={folder}
        environmentId={workspace.environmentId}
        folder={folder}
        connections={connections}
      />
      <Button size="sm" variant="outline" className="self-start" onClick={() => setAdding(true)}>
        <PlusIcon /> Add by hand
      </Button>
      {adding ? (
        <ConnectionDialog
          environmentId={workspace.environmentId}
          folder={folder}
          connection={null}
          onClose={() => setAdding(false)}
        />
      ) : null}
      <DatabaseQuestion />
    </div>
  );
}
