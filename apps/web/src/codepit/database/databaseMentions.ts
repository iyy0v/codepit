import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseContextRecord } from "@codepit/contracts/composerContext";
import {
  type DatabaseCatalog,
  type DatabaseConnection,
  databasesOfFolders,
} from "@codepit/contracts/codepitDatabase";

import { useLoadedCatalogs, useDatabaseState } from "./databaseClient";
import { ENGINES } from "./databaseNames";
import { databaseReference, type Picked, pickRelation, pickSchema } from "./databaseReferences";

export interface DatabaseMentionItem {
  readonly id: string;
  readonly type: "database";
  readonly record: DatabaseContextRecord;
  readonly label: string;
  readonly description: string;
}

const SHOWN = 8;

/** What `@` offers of a project's databases: whole ones, tables, and columns as `table.column`. */
export function matchDatabases(
  databases: ReadonlyArray<{
    readonly connection: DatabaseConnection;
    readonly catalog: DatabaseCatalog;
  }>,
  typed: string,
): ReadonlyArray<DatabaseMentionItem> {
  const query = typed.trim().toLowerCase();
  if (query === "") return [];
  const found: Array<{ rank: number; item: () => DatabaseMentionItem }> = [];
  const offer = (
    connection: DatabaseConnection,
    name: string,
    what: string,
    pick: () => Picked,
  ) => {
    const lower = name.toLowerCase();
    const at = lower.indexOf(query);
    if (at === -1) return;
    const rank = lower === query ? 0 : at === 0 ? 1 : /[._]/.test(lower[at - 1]!) ? 2 : 3;
    found.push({
      rank,
      item: () => {
        const record = databaseReference(connection, pick());
        return {
          id: `database:${connection.id}:${what}:${name}`,
          type: "database",
          record,
          label: name,
          description: `${what} · ${connection.name} · ${ENGINES[connection.target.engine]}`,
        };
      },
    });
  };
  const [table, column] = query.split(".") as [string, string | undefined];
  for (const { catalog, connection } of databases) {
    offer(connection, connection.name, "Database", () =>
      pickSchema(catalog, connection.name, null),
    );
    for (const relation of catalog.relations) {
      offer(connection, relation.name, relation.kind === "table" ? "Table" : "View", () =>
        pickRelation(catalog, relation),
      );
      // Every column of every table would bury the rest, so these wait for the dot.
      if (column === undefined || !relation.name.toLowerCase().endsWith(table)) continue;
      for (const { name, type } of relation.columns) {
        if (!name.toLowerCase().startsWith(column)) continue;
        offer(connection, `${relation.name}.${name}`, `Column, ${type}`, () =>
          pickRelation(catalog, relation, name),
        );
      }
    }
  }
  return found
    .toSorted((a, b) => a.rank - b.rank)
    .slice(0, SHOWN)
    .map(({ item }) => item());
}

/** Only databases that are connected or were looked at: typing `@` never connects to one. */
export function useDatabaseMentions(
  environmentId: EnvironmentId,
  folders: ReadonlyArray<string>,
  query: string | null,
): ReadonlyArray<DatabaseMentionItem> {
  const state = useDatabaseState(query === null ? null : environmentId);
  const connections = databasesOfFolders(state?.connections ?? [], folders);
  const catalogs = useLoadedCatalogs(environmentId, connections);
  if (query === null) return [];
  return matchDatabases(
    connections.flatMap((connection) => {
      const catalog = catalogs[connection.id];
      return catalog === undefined ? [] : [{ connection, catalog }];
    }),
    query,
  );
}
