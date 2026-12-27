import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseConnection,
  DatabaseForeignKey,
  DatabaseRelation,
} from "@codepit/contracts/codepitDatabase";
import { SquareArrowOutUpRightIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { askDatabase, useLoaded } from "./databaseClient";
import type { GridColumn, GridRow } from "./DataGrid";
import type { OpenTable } from "./TableView";

const pretty = (value: string | null, type: string) => {
  if (value === null || !/^jsonb?$/.test(type)) return value;
  try {
    // Numbers JavaScript can't hold would come back changed.
    if (/\d{16}/.test(value)) return value;
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
};

function ValueEditor(props: {
  readonly column: GridColumn;
  readonly value: string | null;
  readonly canEdit: boolean;
  readonly onEdit: (value: string | null) => void;
}) {
  const start = pretty(props.value, props.column.type);
  const [text, setText] = useState(start ?? "");
  const changed = text !== (start ?? "");
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label={props.column.name}
        readOnly={!props.canEdit}
        rows={Math.min(18, Math.max(3, text.split("\n").length + 1))}
        placeholder={props.value === null ? "null" : ""}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      {props.canEdit ? (
        <div className="flex gap-2">
          <Button size="xs" disabled={!changed} onClick={() => props.onEdit(text)}>
            Change
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={props.value === null}
            onClick={() => props.onEdit(null)}
          >
            Set to null
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The selected value in full, the rest of its row, and the rows elsewhere that point to it. */
export function RowPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly relation: DatabaseRelation;
  readonly columns: ReadonlyArray<GridColumn>;
  readonly row: GridRow | null;
  readonly column: number;
  readonly rowKey: Readonly<Record<string, string | null>> | null;
  readonly clipped: boolean;
  readonly canEdit: boolean;
  readonly referencedBy: ReadonlyArray<DatabaseForeignKey>;
  /** `whole` is the stored value when the table only had its beginning. */
  readonly onEdit: (value: string | null, whole?: string | null) => void;
  readonly onOpen: OpenTable;
}) {
  const { columns, row, rowKey } = props;
  const column = columns[props.column];
  const needsWhole = props.clipped && rowKey !== null && column !== undefined;
  const cell = `${JSON.stringify(rowKey)} ${column?.name ?? ""} ${needsWhole}`;
  const whole = useLoaded(cell, async () =>
    needsWhole
      ? (
          await askDatabase<"cell">(props.environmentId, props.connection, {
            op: "cell",
            relation: props.relation,
            key: rowKey,
            column: column.name,
          })
        ).value
      : null,
  );
  if (row === null || column === undefined) {
    return (
      <aside className="w-80 shrink-0 border-l border-border p-3 text-xs text-muted-foreground">
        Select a row to see it here.
      </aside>
    );
  }
  const ready = !needsWhole || (whole.key === cell && !whole.loading && whole.error === null);
  const value = needsWhole ? whole.data : (row[props.column] ?? null);
  return (
    <aside
      aria-label="Row details"
      className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-3 text-xs"
    >
      <section className="flex flex-col gap-2">
        <h3 className="flex items-baseline gap-2 font-medium">
          {column.name}
          <span className="font-mono font-normal text-muted-foreground">{column.type}</span>
        </h3>
        {ready ? (
          <ValueEditor
            key={`${cell} ${value ?? "null"}`}
            column={column}
            value={value}
            canEdit={props.canEdit}
            onEdit={(next) => props.onEdit(next, needsWhole ? whole.data : undefined)}
          />
        ) : (
          <p className="text-muted-foreground">{whole.error ?? "Loading the whole value…"}</p>
        )}
      </section>
      <dl className="flex flex-col gap-1.5">
        {columns.map(({ name }, index) => (
          <div key={name} className="flex flex-col">
            <dt className="text-2xs text-muted-foreground">{name}</dt>
            <dd className="line-clamp-3 font-mono break-all select-text">
              {row[index] ?? <span className="text-muted-foreground/60 italic">null</span>}
            </dd>
          </div>
        ))}
      </dl>
      {props.referencedBy.length > 0 ? (
        <section className="flex flex-col items-start gap-1">
          <h3 className="font-medium">Rows that point here</h3>
          {props.referencedBy.map((key) => (
            <Button
              key={`${key.from.schema}.${key.from.name}.${key.name}`}
              size="xs"
              variant="ghost"
              onClick={() =>
                props.onOpen(
                  key.from,
                  key.columns.map((name, index) => ({
                    column: name,
                    operator: "=",
                    value:
                      row[columns.findIndex((each) => each.name === key.toColumns[index])] ?? "",
                  })),
                )
              }
            >
              <SquareArrowOutUpRightIcon /> {key.from.name}.{key.columns.join(", ")}
            </Button>
          ))}
        </section>
      ) : null}
    </aside>
  );
}
