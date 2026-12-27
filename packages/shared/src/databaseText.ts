// Codepit: what is in a database as short text, for agents.
import type {
  DatabaseCatalog,
  DatabaseCatalogRelation,
  DatabaseForeignKey,
} from "@codepit/contracts/codepitDatabase";

const linkText = ({ columns, from, to, toColumns }: DatabaseForeignKey) =>
  `${from.schema}.${from.name}(${columns.join(", ")}) -> ${to.schema}.${to.name}(${toColumns.join(", ")})`;

const about = ({ kind, rows }: DatabaseCatalogRelation) =>
  [kind, ...(rows === null ? [] : [`about ${rows} rows`])].join(", ");

/** As many lines as fit, and how many are left out. */
export function fitLines(all: ReadonlyArray<string>, what: string, limit: number): string {
  let size = 0;
  const end = all.findIndex((line) => {
    size += line.length + 1;
    return size > limit;
  });
  return end === -1
    ? all.join("\n")
    : [...all.slice(0, end), `(${all.length - end} more ${what} don't fit)`].join("\n");
}

/** Every table with its columns and links; only the names when that is too much. */
export function catalogText(
  { foreignKeys, relations, version }: DatabaseCatalog,
  limit: number,
): string {
  const full = relations.map((relation) => {
    const fields = relation.columns
      .map((column) => `${column.name} ${column.type}${column.primaryKey ? " pk" : ""}`)
      .join(", ");
    return `${relation.schema}.${relation.name} (${about(relation)})${fields === "" ? "" : `: ${fields}`}`;
  });
  const whole = [version, ...full, ...foreignKeys.map(linkText)].join("\n");
  if (whole.length <= limit) return whole;
  const names = relations.map(({ name, schema }) => `${schema}.${name}`);
  return fitLines(
    [version, "Names only; read a table for its columns.", ...names],
    "tables",
    limit,
  );
}

/** One table or column with what links to it and speeds it up. */
export function relationText(
  catalog: DatabaseCatalog,
  relation: DatabaseCatalogRelation,
  only: string | null,
): string {
  const same = (other: { readonly schema: string; readonly name: string }) =>
    other.schema === relation.schema && other.name === relation.name;
  const columns = relation.columns.filter(({ name }) => only === null || name === only);
  const links = catalog.foreignKeys.filter(
    ({ columns: from, from: table, to, toColumns }) =>
      (same(table) && (only === null || from.includes(only))) ||
      (same(to) && (only === null || toColumns.includes(only))),
  );
  const indexes = catalog.indexes.filter(
    ({ definition, relation: table }) =>
      same(table) && (only === null || new RegExp(`\\b${escape(only)}\\b`).test(definition)),
  );
  return [
    `${relation.schema}.${relation.name} (${about(relation)})`,
    ...columns.map(
      (column) =>
        `  ${column.name} ${column.type}${column.primaryKey ? " primary key" : ""}${column.nullable ? "" : " not null"}${column.default === null ? "" : ` default ${column.default}`}`,
    ),
    ...(links.length === 0 ? [] : ["links:", ...links.map((link) => `  ${linkText(link)}`)]),
    ...(indexes.length === 0
      ? []
      : ["indexes:", ...indexes.map(({ definition }) => `  ${definition}`)]),
  ].join("\n");
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
