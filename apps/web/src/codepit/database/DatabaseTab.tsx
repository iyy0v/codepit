import type { DatabaseFilter, DatabaseRelation } from "@codepit/contracts/codepitDatabase";
import { useRouter } from "@tanstack/react-router";
import { LockIcon, LockOpenIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { openDatabaseTab } from "../codepitNavigation";
import { useCodepitStore, type CodepitDatabaseTab, type CodepitWorkspace } from "../codepitStore";
import { ActivityView } from "./ActivityView";
import { BackupsView } from "./BackupsView";
import { CompareView } from "./CompareView";
import { actOnDatabase, unlockWrites, useDatabaseState, useWritable } from "./databaseClient";
import { ENGINES } from "./databaseNames";
import { LabelBadge, Loading } from "./DatabaseParts";
import { AddToChatContext, useAddToWorkspaceChat } from "./databaseChat";
import { DatabaseQuestion } from "./DatabaseQuestion";
import { DiagramView } from "./DiagramView";
import { DocumentsView } from "./DocumentsView";
import { KeysView } from "./KeysView";
import { QueryView } from "./QueryView";
import { TableView } from "./TableView";

const NO_FILTERS: ReadonlyArray<DatabaseFilter> = [];

export default function DatabaseTab(props: {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitDatabaseTab;
}) {
  const { tab, workspace } = props;
  const { environmentId } = workspace;
  const router = useRouter();
  const state = useDatabaseState(environmentId);
  // The panel asks its questions itself while it is open.
  const panelOpen = useCodepitStore((codepit) => codepit.activeTool === "databases");
  const connection = state?.connections.find(({ id }) => id === tab.connectionId);
  const add = useAddToWorkspaceChat(workspace, connection);
  if (state === null) return <Loading />;
  if (connection === undefined) {
    return (
      <p className="m-auto text-sm text-muted-foreground">
        This connection was removed. Close the tab, or add it again in the Databases panel.
      </p>
    );
  }
  const shared = { environmentId, connection };
  const open = (relation: DatabaseRelation, filters?: ReadonlyArray<DatabaseFilter>) =>
    openDatabaseTab(router, workspace, {
      connectionId: connection.id,
      title: relation.name,
      view: {
        kind: "table",
        schema: relation.schema,
        name: relation.name,
        ...(filters === undefined ? {} : { filters }),
      },
    });
  const { view } = tab;
  const body = () => {
    switch (view.kind) {
      case "table":
        return (
          <TableView
            {...shared}
            tabId={tab.id}
            relation={view}
            filters={view.filters ?? NO_FILTERS}
            onOpen={open}
          />
        );
      case "collection":
        return <DocumentsView {...shared} tabId={tab.id} relation={view} />;
      case "keys":
        return <KeysView {...shared} tabId={tab.id} />;
      case "query":
        return (
          <QueryView
            {...shared}
            workspaceId={workspace.id}
            tabId={tab.id}
            text={tab.text ?? ""}
            saved={state.queries.find(({ id }) => id === view.queryId) ?? null}
          />
        );
      case "diagram":
        return <DiagramView {...shared} onOpen={open} />;
      case "activity":
        return <ActivityView {...shared} />;
      case "backups":
        return <BackupsView {...shared} />;
      case "compare":
        return <CompareView {...shared} others={state.connections} />;
    }
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ConnectionBar {...shared} />
      <AddToChatContext value={add}>{body()}</AddToChatContext>
      {panelOpen ? null : <DatabaseQuestion />}
    </div>
  );
}

function ConnectionBar(props: Parameters<typeof ActivityView>[0]) {
  const { connection, environmentId } = props;
  const writable = useWritable(connection);
  const { label, target } = connection;
  return (
    <div
      className={cn(
        "flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 text-xs",
        label === "production" && "bg-destructive/10",
        label === "staging" && "bg-warning/8",
      )}
    >
      <span className="truncate font-medium">{connection.name}</span>
      <LabelBadge label={label} />
      <span className="min-w-0 truncate text-muted-foreground">
        {ENGINES[target.engine]} · {target.host}
        {target.srv || target.host.includes(",") ? "" : `:${target.port}`}
        {target.database === "" ? "" : ` · ${target.database}`}
        {connection.viaVpn ? " · through the VPN" : ""}
        {target.ssh === null ? "" : ` · through ${target.ssh}`}
      </span>
      {label === "development" ? null : (
        <Button
          size="xs"
          className="ml-auto"
          variant={writable ? "warning-outline" : "ghost"}
          onClick={() =>
            writable
              ? void actOnDatabase(environmentId, { kind: "lock", id: connection.id })
              : void unlockWrites(environmentId, connection)
          }
        >
          {writable ? <LockOpenIcon /> : <LockIcon />}
          {writable ? "Writes allowed" : "Only reading"}
        </Button>
      )}
    </div>
  );
}
