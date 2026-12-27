// oxlint-disable react/no-array-index-key -- a new column has no identity until it is named
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseConnection, DatabaseRelation } from "@codepit/contracts/codepitDatabase";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { askDatabase, useCatalog, useLoaded } from "./databaseClient";
import { AddToChatButton, Loading, Problem, Report } from "./DatabaseParts";
import { pickRelation } from "./databaseReferences";
import {
  alterTableSql,
  type ColumnDraft,
  createIndexSql,
  createTableSql,
  draftOf,
  nameOf,
} from "./schemaSql";
import { SqlPreview } from "./SqlPreview";

const TYPES = [
  "text",
  "integer",
  "bigint",
  "numeric",
  "boolean",
  "date",
  "timestamp with time zone",
  "uuid",
  "jsonb",
  "double precision",
  "character varying(255)",
  "bytea",
  "text[]",
];
const NEW_COLUMN: ColumnDraft = {
  from: null,
  name: "",
  type: "text",
  nullable: true,
  default: "",
  primaryKey: false,
};

function ColumnsEditor(props: {
  readonly columns: ReadonlyArray<ColumnDraft>;
  readonly withKey: boolean;
  readonly onChange: (columns: ReadonlyArray<ColumnDraft>) => void;
}) {
  const { columns, onChange } = props;
  const change = (at: number, patch: Partial<ColumnDraft>) =>
    onChange(columns.map((column, index) => (index === at ? { ...column, ...patch } : column)));
  return (
    <div className="flex flex-col gap-1.5">
      <datalist id="database-types">
        {TYPES.map((type) => (
          <option key={type} value={type} />
        ))}
      </datalist>
      {columns.map((column, at) => {
        const computed = column.default === "identity" || column.default.startsWith("generated: ");
        return (
          <div key={at} className="flex flex-wrap items-center gap-2 text-xs">
            <Input
              size="sm"
              className="w-44"
              aria-label="Name"
              placeholder="name"
              value={column.name}
              onChange={(event) => change(at, { name: event.currentTarget.value })}
            />
            <Input
              size="sm"
              className="w-52"
              aria-label={`Type of ${column.name}`}
              list="database-types"
              value={column.type}
              onChange={(event) => change(at, { type: event.currentTarget.value })}
            />
            <Input
              size="sm"
              className="w-52"
              aria-label={`Default of ${column.name}`}
              placeholder="no default"
              disabled={computed}
              value={column.default}
              onChange={(event) => change(at, { default: event.currentTarget.value })}
            />
            <Label>
              <Checkbox
                checked={!column.nullable}
                onCheckedChange={(checked) => change(at, { nullable: !checked })}
              />
              Required
            </Label>
            {props.withKey ? (
              <Label>
                <Checkbox
                  checked={column.primaryKey}
                  onCheckedChange={(checked) =>
                    change(at, { primaryKey: checked, ...(checked ? { nullable: false } : {}) })
                  }
                />
                Primary key
              </Label>
            ) : null}
            <Button
              size="icon-xs"
              variant="ghost-destructive"
              aria-label={`Remove ${column.name || "column"}`}
              onClick={() => onChange(columns.filter((_, index) => index !== at))}
            >
              <Trash2Icon />
            </Button>
          </div>
        );
      })}
      <Button
        size="xs"
        variant="ghost"
        className="self-start"
        onClick={() => onChange([...columns, NEW_COLUMN])}
      >
        <PlusIcon /> Column
      </Button>
    </div>
  );
}

export function StructureView(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly relation: DatabaseRelation;
  readonly onChanged: () => void;
}) {
  const { connection, environmentId, relation } = props;
  const { catalog } = useCatalog(environmentId, connection);
  const table = useLoaded(`${connection.id} ${relation.schema}.${relation.name}`, () =>
    askDatabase<"table">(environmentId, connection, { op: "table", relation }),
  );
  const known = catalog?.relations.find(
    ({ schema, name }) => schema === relation.schema && name === relation.name,
  );
  const [draft, setDraft] = useState<ReadonlyArray<ColumnDraft> | null>(null);
  const [indexed, setIndexed] = useState<ReadonlyArray<string>>([]);
  const [unique, setUnique] = useState(false);
  const [more, setMore] = useState<ReadonlyArray<string>>([]);

  if (table.error !== null) return <Problem text={table.error} onRetry={table.reload} />;
  if (table.data === null) return <Loading />;

  const canEdit = connection.target.engine === "postgres" && known?.kind === "table";
  const unnamed = draft?.some(({ name, type }) => name.trim() === "" || type.trim() === "");
  const statements =
    draft === null || known === undefined
      ? []
      : [
          ...(unnamed ? [] : alterTableSql(relation, known.columns, draft)),
          ...(indexed.length === 0 ? [] : [createIndexSql(relation, indexed, unique)]),
          ...more,
        ];
  const stop = () => {
    setDraft(null);
    setIndexed([]);
    setMore([]);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4">
      {catalog === null || known === undefined ? null : (
        <span className="-mb-3 self-start">
          <AddToChatButton
            label={`Add ${relation.name} to chat`}
            text="Add to chat"
            pick={() => pickRelation(catalog, known)}
          />
        </span>
      )}
      {canEdit && draft === null ? (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => setDraft(known.columns.map(draftOf))}
        >
          <PencilIcon /> Edit structure
        </Button>
      ) : null}
      {draft === null || known === undefined ? null : (
        <section className="flex flex-col gap-4 rounded-md border border-border p-3">
          <h3 className="text-sm font-medium">Columns</h3>
          <ColumnsEditor columns={draft} withKey={false} onChange={setDraft} />
          <h3 className="text-sm font-medium">New index</h3>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {known.columns.map(({ name }) => (
              <Label key={name}>
                <Checkbox
                  checked={indexed.includes(name)}
                  onCheckedChange={(checked) =>
                    setIndexed(
                      checked ? [...indexed, name] : indexed.filter((each) => each !== name),
                    )
                  }
                />
                {name}
                {indexed.includes(name) && indexed.length > 1
                  ? ` (${indexed.indexOf(name) + 1})`
                  : ""}
              </Label>
            ))}
            <Label>
              <Checkbox checked={unique} onCheckedChange={(checked) => setUnique(checked)} />
              <strong>No duplicates</strong>
            </Label>
          </div>
          <div className="flex flex-wrap gap-2">
            {(catalog?.indexes ?? [])
              .filter(
                (index) =>
                  !index.constraint &&
                  index.relation.schema === relation.schema &&
                  index.relation.name === relation.name,
              )
              .map((index) => {
                const sql = `drop index ${nameOf({ schema: relation.schema, name: index.name })};`;
                return (
                  <Button
                    key={index.name}
                    size="xs"
                    variant="destructive-outline"
                    aria-pressed={more.includes(sql)}
                    onClick={() =>
                      setMore(
                        more.includes(sql) ? more.filter((each) => each !== sql) : [...more, sql],
                      )
                    }
                  >
                    {more.includes(sql) ? "Keep" : "Drop"} index {index.name}
                  </Button>
                );
              })}
            <Button
              size="xs"
              variant="destructive-outline"
              onClick={() => {
                const sql = `drop table ${nameOf(relation)};`;
                setMore(more.includes(sql) ? more.filter((each) => each !== sql) : [...more, sql]);
              }}
            >
              {more.some((sql) => sql.startsWith("drop table")) ? "Keep" : "Drop"} this table
            </Button>
          </div>
          {unnamed ? (
            <p className="text-xs text-muted-foreground">Every column needs a name and a type.</p>
          ) : null}
          {statements.length === 0 ? (
            <p className="text-xs text-muted-foreground">Change something to see the SQL for it.</p>
          ) : (
            <SqlPreview
              environmentId={environmentId}
              connection={connection}
              statements={statements}
              action="Change structure"
              onDone={() => {
                stop();
                table.reload();
                props.onChanged();
              }}
            />
          )}
          <Button size="xs" variant="ghost" className="self-start" onClick={stop}>
            Cancel
          </Button>
        </section>
      )}
      {table.data.reports.map((report) => (
        <Report key={report.title} report={report} />
      ))}
      {table.data.definition === "" ? null : (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">As SQL</h3>
          <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs select-text">
            {table.data.definition}
          </pre>
        </section>
      )}
    </div>
  );
}

/** A form for a new table. */
export function NewTable(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly onDone: (relation: DatabaseRelation) => void;
}) {
  const [schema, setSchema] = useState("public");
  const [name, setName] = useState("");
  const [columns, setColumns] = useState<ReadonlyArray<ColumnDraft>>([
    {
      from: null,
      name: "id",
      type: "bigint",
      nullable: false,
      default: "identity",
      primaryKey: true,
    },
    NEW_COLUMN,
  ]);
  const ready =
    name.trim() !== "" &&
    schema.trim() !== "" &&
    columns.length > 0 &&
    columns.every((column) => column.name.trim() !== "" && column.type.trim() !== "");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2">
        <Input
          aria-label="Schema"
          className="w-36"
          value={schema}
          onChange={(event) => setSchema(event.currentTarget.value)}
        />
        <Input
          autoFocus
          aria-label="Table name"
          placeholder="Table name"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </div>
      <ColumnsEditor columns={columns} withKey onChange={setColumns} />
      {ready ? (
        <SqlPreview
          environmentId={props.environmentId}
          connection={props.connection}
          statements={[createTableSql({ schema, name }, columns)]}
          action="Create table"
          onDone={() => props.onDone({ schema, name })}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          Name the table and each column to see the SQL.
        </p>
      )}
    </div>
  );
}
