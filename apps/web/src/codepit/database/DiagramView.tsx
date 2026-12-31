import "@xyflow/react/dist/style.css";

import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseCatalog,
  DatabaseCatalogRelation,
  DatabaseConnection,
} from "@codepit/contracts/codepitDatabase";
import * as Dagre from "@dagrejs/dagre";
import {
  Background,
  Controls,
  type Edge,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import { KeyRoundIcon } from "lucide-react";
import { useState } from "react";

import { Input } from "../../components/ui/input";
import { useTheme } from "../../hooks/useTheme";
import { useCatalog } from "./databaseClient";
import { showContextMenu } from "../contextMenu";
import { useAddToChat } from "./databaseChat";
import { AddToChatButton, Loading, Problem, Toolbar } from "./DatabaseParts";
import { pickRelation, pickSchema } from "./databaseReferences";
import type { OpenTable } from "./TableView";

const WIDTH = 240;
const LINE = 20;
const HEAD = 32;
const COLUMNS = 14;

type TableNode = Node<{
  readonly table: DatabaseCatalogRelation;
  readonly links: ReadonlySet<string>;
}>;
const keyOf = ({ schema, name }: { readonly schema: string; readonly name: string }) =>
  `${schema}.${name}`;
/** Keys and links first: they are what a diagram is read for. */
const shownColumns = (table: DatabaseCatalogRelation, links: ReadonlySet<string>) => {
  const rank = (name: string, primaryKey: boolean) => (primaryKey ? 0 : links.has(name) ? 1 : 2);
  return table.columns
    .toSorted((a, b) => rank(a.name, a.primaryKey) - rank(b.name, b.primaryKey))
    .slice(0, COLUMNS);
};
const heightOf = (table: DatabaseCatalogRelation) =>
  HEAD +
  8 +
  LINE * (Math.min(COLUMNS, table.columns.length) + (table.columns.length > COLUMNS ? 1 : 0));

function TableCard({ data }: NodeProps<TableNode>) {
  const { links, table } = data;
  return (
    <div
      className="rounded-md border border-border bg-card text-xs shadow-sm"
      style={{ width: WIDTH, height: heightOf(table) }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
      <Handle type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
      <div
        className="flex items-center truncate rounded-t-md border-b border-border bg-muted px-2 font-medium"
        style={{ height: HEAD }}
      >
        {table.schema === "public" ? table.name : keyOf(table)}
      </div>
      {shownColumns(table, links).map((column) => (
        <div
          key={column.name}
          className="flex items-center gap-1.5 px-2 font-mono text-2xs"
          style={{ height: LINE }}
        >
          {column.primaryKey ? (
            <KeyRoundIcon className="size-3 shrink-0 text-warning-foreground" />
          ) : null}
          <span className={links.has(column.name) ? "truncate font-semibold" : "truncate"}>
            {column.name}
          </span>
          <span className="ml-auto max-w-24 shrink-0 truncate text-muted-foreground">
            {column.type}
          </span>
        </div>
      ))}
      {table.columns.length > COLUMNS ? (
        <div className="px-2 text-2xs text-muted-foreground">
          {table.columns.length - COLUMNS} more
        </div>
      ) : null}
    </div>
  );
}
const NODE_TYPES = { table: TableCard };

function layOut(catalog: DatabaseCatalog, search: string) {
  const all = catalog.relations.filter(({ kind }) => kind === "table");
  const matches = new Set(
    all.filter((table) => keyOf(table).includes(search.toLowerCase())).map(keyOf),
  );
  // What was searched for, with everything it is linked to.
  const near = new Set(
    search === ""
      ? matches
      : catalog.foreignKeys.flatMap(({ from, to }) =>
          matches.has(keyOf(from)) || matches.has(keyOf(to)) ? [keyOf(from), keyOf(to)] : [],
        ),
  );
  const tables = all.filter((table) => matches.has(keyOf(table)) || near.has(keyOf(table)));
  const names = new Set(tables.map(keyOf));
  const links = catalog.foreignKeys.filter(
    ({ from, to }) => names.has(keyOf(from)) && names.has(keyOf(to)),
  );
  const graph = new Dagre.graphlib.Graph()
    .setGraph({ rankdir: "LR", nodesep: 30, ranksep: 90 })
    .setDefaultEdgeLabel(() => ({}));
  const linked = new Set(links.flatMap(({ from, to }) => [keyOf(from), keyOf(to)]));
  for (const table of tables) {
    if (linked.has(keyOf(table))) {
      graph.setNode(keyOf(table), { width: WIDTH, height: heightOf(table) });
    }
  }
  for (const { from, to } of links) {
    if (keyOf(from) !== keyOf(to)) graph.setEdge(keyOf(from), keyOf(to));
  }
  Dagre.layout(graph);
  // Tables without links would make one endless column, so they go in rows below.
  const bottom = Math.max(
    0,
    ...[...linked].map((id) => graph.node(id).y + graph.node(id).height / 2),
  );
  let row = { x: 0, y: bottom + 60, height: 0 };
  const nodes = tables.map((table): TableNode => {
    const id = keyOf(table);
    const placed = linked.has(id) ? graph.node(id) : null;
    let position: { x: number; y: number };
    if (placed === null) {
      if (row.x > 6 * (WIDTH + 30)) row = { x: 0, y: row.y + row.height + 30, height: 0 };
      position = { x: row.x, y: row.y };
      row = { x: row.x + WIDTH + 30, y: row.y, height: Math.max(row.height, heightOf(table)) };
    } else position = { x: placed.x - WIDTH / 2, y: placed.y - heightOf(table) / 2 };
    return {
      id,
      type: "table",
      position,
      data: {
        table,
        links: new Set(
          links.filter(({ from }) => keyOf(from) === id).flatMap(({ columns }) => columns),
        ),
      },
    };
  });
  const edges = links.map(({ columns, from, name, to }): Edge => ({
    id: `${keyOf(from)} ${name}`,
    source: keyOf(from),
    target: keyOf(to),
    label: columns.join(", "),
    labelStyle: { fontSize: 10, fill: "var(--color-muted-foreground)" },
    labelBgStyle: { fill: "var(--color-background)" },
  }));
  return { nodes, edges };
}

export function DiagramView(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly onOpen: OpenTable;
}) {
  const { catalog, error, reload } = useCatalog(props.environmentId, props.connection);
  const { resolvedTheme } = useTheme();
  const [search, setSearch] = useState("");
  const add = useAddToChat();
  const graph = catalog === null ? null : layOut(catalog, search);
  if (graph === null) {
    return error === null ? <Loading /> : <Problem text={error} onRetry={reload} />;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Diagram">
        <Input
          size="sm"
          className="w-64"
          aria-label="Show one table and what it is linked to"
          placeholder="Show one table and its links"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        {catalog === null ? null : (
          <AddToChatButton
            label="Add the whole structure to chat"
            text="Add to chat"
            pick={() => pickSchema(catalog, props.connection.name, null)}
          />
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {graph.nodes.length} tables, {graph.edges.length} links. Double-click one to open it.
        </span>
      </Toolbar>
      <div className="min-h-0 flex-1">
        <ReactFlow
          key={`${search} ${graph.nodes.length}`}
          style={{ colorScheme: resolvedTheme, backgroundColor: "transparent" }}
          defaultNodes={graph.nodes}
          defaultEdges={graph.edges}
          nodeTypes={NODE_TYPES}
          nodesConnectable={false}
          fitView
          minZoom={0.05}
          onlyRenderVisibleElements
          onNodeDoubleClick={(_, node) => props.onOpen(node.data.table)}
          onNodeContextMenu={(event, node) => {
            if (add === null || catalog === null) return;
            void showContextMenu(event, [
              {
                label: `Add ${node.data.table.name} to chat`,
                run: () => add(pickRelation(catalog, node.data.table)),
              },
            ]);
          }}
        >
          <Background bgColor="transparent" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}
