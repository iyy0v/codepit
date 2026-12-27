// oxlint-disable react/no-array-index-key -- two filters can be the same
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseChange,
  DatabaseConnection,
  DatabaseFilter,
  DatabaseRelation,
  DatabaseResultColumn,
  DatabaseSort,
} from "@codepit/contracts/codepitDatabase";
import {
  ColumnsSettingsIcon,
  FilterIcon,
  MessageSquarePlusIcon,
  PanelRightIcon,
  PlusIcon,
  RefreshCwIcon,
  Table2Icon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuShortcut, MenuTrigger } from "../../components/ui/menu";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { randomUUID } from "../../lib/utils";
import {
  askDatabase,
  callDatabase,
  showProblem,
  useCatalog,
  useTabState,
  useWhenShown,
  useWritable,
} from "./databaseClient";
import { useAddToChat } from "./databaseChat";
import { Choice, Loading, Problem, Toolbar } from "./DatabaseParts";
import { type GridBox, pickColumn, pickRelation, pickRows, pickValue } from "./databaseReferences";
import { DataGrid, type GridCell, type GridColumn, type GridRow } from "./DataGrid";
import { ExportMenu } from "./ExportMenu";
import { ImportDialog } from "./ImportDialog";
import { RowPanel } from "./RowPanel";
import { StructureView } from "./StructureView";

const PAGE = 200;
type Values = Readonly<Record<string, string | null>>;

interface Loaded {
  readonly columns: ReadonlyArray<DatabaseResultColumn>;
  readonly rows: ReadonlyArray<GridRow>;
  /** `row:column` of each value that is cut short. */
  readonly clipped: ReadonlySet<string>;
  readonly more: boolean;
}
interface Edits {
  readonly updates: Readonly<Record<string, { key: Values; set: Values; was: Values }>>;
  readonly deletes: Readonly<Record<string, Values>>;
  readonly added: ReadonlyArray<{ readonly id: string; readonly values: Values }>;
}
const NO_EDITS: Edits = { updates: {}, deletes: {}, added: [] };

const OPERATORS: ReadonlyArray<{
  readonly value: DatabaseFilter["operator"];
  readonly label: string;
}> = [
  { value: "=", label: "is" },
  { value: "!=", label: "is not" },
  { value: "contains", label: "contains" },
  { value: ">", label: ">" },
  { value: ">=", label: "≥" },
  { value: "<", label: "<" },
  { value: "<=", label: "≤" },
  { value: "null", label: "is null" },
  { value: "not-null", label: "isn't null" },
];

export interface OpenTable {
  (relation: DatabaseRelation, filters?: ReadonlyArray<DatabaseFilter>): void;
}

function FilterRow(props: {
  readonly filter: DatabaseFilter;
  readonly columns: ReadonlyArray<string>;
  readonly onChange: (filter: DatabaseFilter | null) => void;
}) {
  const { filter } = props;
  const [text, setText] = useState(filter.value);
  const apply = () => text !== filter.value && props.onChange({ ...filter, value: text });
  return (
    <div className="flex items-center gap-1">
      <Choice
        label="Column"
        value={filter.column}
        options={props.columns.map((name) => ({ value: name, label: name }))}
        onPick={(column) => props.onChange({ ...filter, column })}
      />
      <Choice
        label="Comparison"
        value={filter.operator}
        options={OPERATORS}
        onPick={(operator) => props.onChange({ ...filter, operator })}
      />
      {filter.operator === "null" || filter.operator === "not-null" ? null : (
        <Input
          size="sm"
          aria-label="Value"
          className="w-40"
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          onBlur={apply}
          onKeyDown={(event) => event.key === "Enter" && apply()}
        />
      )}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Remove filter"
        onClick={() => props.onChange(null)}
      >
        <XIcon />
      </Button>
    </div>
  );
}

function ReviewDialog(props: {
  readonly statements: ReadonlyArray<string>;
  readonly onClose: () => void;
  readonly onSave: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Save these changes?</DialogTitle>
          <DialogDescription>
            They are saved together: if one fails, none of them is kept.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap select-text">
            {props.statements.join("\n")}
          </pre>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            Keep editing
          </Button>
          <Button
            disabled={saving}
            onClick={() => {
              setSaving(true);
              void props.onSave().finally(() => setSaving(false));
            }}
          >
            Save {props.statements.length} {props.statements.length === 1 ? "change" : "changes"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function TableView(props: {
  readonly tabId: string;
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly relation: DatabaseRelation;
  readonly filters: ReadonlyArray<DatabaseFilter>;
  readonly onOpen: OpenTable;
}) {
  const { connection, environmentId, relation, tabId } = props;
  const { catalog, reload: reloadCatalog } = useCatalog(environmentId, connection);
  const writable = useWritable(connection);
  const [mode, setMode] = useTabState<"data" | "structure">(tabId, "mode", "data");
  const [filters, setFilters] = useTabState(tabId, "filters", props.filters);
  const [where, setWhere] = useTabState(tabId, "where", "");
  const [sort, setSort] = useTabState<ReadonlyArray<DatabaseSort>>(tabId, "sort", []);
  const [loaded, setLoaded] = useTabState<Loaded | null>(tabId, "loaded", null);
  const [count, setCount] = useTabState<{ rows: number; exact: boolean } | null>(
    tabId,
    "count",
    null,
  );
  const [edits, setEdits] = useTabState<Edits>(tabId, "edits", NO_EDITS);
  const [filtering, setFiltering] = useTabState(tabId, "filtering", props.filters.length > 0);
  const [details, setDetails] = useTabState(tabId, "details", false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<{ focus: GridCell; rows: [number, number] } | null>(
    null,
  );
  const [review, setReview] = useState<ReadonlyArray<string> | null>(null);
  const [importing, setImporting] = useState(false);
  const request = useRef(0);

  const known = catalog?.relations.find(
    ({ schema, name }) => schema === relation.schema && name === relation.name,
  );
  const keyColumns = known?.columns.filter((column) => column.primaryKey).map(({ name }) => name);
  const foreignKeys =
    catalog?.foreignKeys.filter(
      ({ from }) => from.schema === relation.schema && from.name === relation.name,
    ) ?? [];
  const query = { relation, filters, where, sort };

  const load = async (offset: number, from: Loaded | null, asked: typeof query) => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const page = await askDatabase<"rows">(environmentId, connection, {
        op: "rows",
        ...asked,
        offset,
        limit: PAGE,
      });
      if (mine !== request.current) return;
      const before = offset === 0 ? null : from;
      setLoaded({
        columns: page.columns,
        rows: [...(before?.rows ?? []), ...page.rows],
        clipped: new Set([
          ...(before?.clipped ?? []),
          ...page.clipped.map(([row, column]) => `${row! + offset}:${column}`),
        ]),
        more: page.more,
      });
      setError(null);
    } catch (cause) {
      if (mine === request.current)
        setError(cause instanceof Error ? cause.message : String(cause));
    }
    if (mine === request.current) setLoading(false);
  };
  const reload = (change?: Partial<typeof query>) => {
    const next = { ...query, ...change };
    setSelected(null);
    void load(0, null, next);
    setCount(null);
    askDatabase<"count">(environmentId, connection, { op: "count", ...next }).then(
      ({ rows, exact }) => setCount({ rows, exact }),
      () => undefined,
    );
  };
  useWhenShown(() => {
    // A tab shown again keeps the rows it had.
    if (loaded === null) reload();
  });

  const applyFilters = (next: ReadonlyArray<DatabaseFilter>) => {
    setFilters(next);
    reload({ filters: next });
  };

  const columns: ReadonlyArray<GridColumn> = (loaded?.columns ?? []).map((column) => {
    const link = foreignKeys.find((key) => key.columns.includes(column.name));
    return {
      ...column,
      primaryKey: keyColumns?.includes(column.name) ?? false,
      ...(link === undefined ? {} : { link: link.to.name }),
    };
  });
  const at = (name: string) => columns.findIndex((column) => column.name === name);
  const keyOf = (row: GridRow): Values | null =>
    keyColumns === undefined || keyColumns.length === 0
      ? null
      : Object.fromEntries(keyColumns.map((name) => [name, row[at(name)] ?? null]));
  const addedCount = edits.added.length;
  const originalOf = (row: number) => loaded?.rows[row - addedCount];
  const rowKey = (row: number) => {
    const original = originalOf(row);
    const key = original === undefined ? null : keyOf(original);
    return key === null ? null : JSON.stringify(key);
  };
  const shown: ReadonlyArray<GridRow> = [
    ...edits.added.map(({ values }) => columns.map(({ name }) => values[name] ?? null)),
    ...(loaded?.rows ?? []).map((row) => {
      if (Object.keys(edits.updates).length === 0) return row;
      const key = keyOf(row);
      const update = key === null ? undefined : edits.updates[JSON.stringify(key)];
      return update === undefined
        ? row
        : row.map((value, index) => {
            const name = columns[index]!.name;
            return name in update.set ? update.set[name]! : value;
          });
    }),
  ];
  const editable = known?.kind === "table";
  const isClipped = ({ row, column }: GridCell) =>
    loaded?.clipped.has(`${row - addedCount}:${column}`) ?? false;

  const edit = ({ row, column }: GridCell, value: string | null, whole?: string | null) => {
    const { name } = columns[column]!;
    if (row < addedCount) {
      setEdits((before) => ({
        ...before,
        added: before.added.map((each, index) =>
          index === row ? { ...each, values: { ...each.values, [name]: value } } : each,
        ),
      }));
      return;
    }
    const original = originalOf(row)!;
    const key = keyOf(original);
    if (key === null) return;
    const id = JSON.stringify(key);
    const before = whole === undefined ? (original[column] ?? null) : whole;
    setEdits((all) => {
      const known = all.updates[id] ?? { key, set: {}, was: {} };
      const set = { ...known.set, [name]: value };
      const was = { ...known.was, [name]: before };
      if (value === before) {
        delete set[name];
        delete was[name];
      }
      const others = Object.fromEntries(Object.entries(all.updates).filter(([key]) => key !== id));
      return {
        ...all,
        updates: Object.keys(set).length === 0 ? others : { ...others, [id]: { key, set, was } },
      };
    });
  };
  const toggleDeleted = () => {
    if (selected === null) return;
    const [first, last] = selected.rows;
    setEdits((before) => {
      const deletes = { ...before.deletes };
      const picked = Array.from({ length: last - first + 1 }, (_, index) => first + index);
      const existing = picked.filter((row) => row >= addedCount);
      const all = existing.every((row) => (rowKey(row) ?? "") in deletes);
      for (const row of existing) {
        const id = rowKey(row);
        if (id === null) continue;
        if (all) delete deletes[id];
        else deletes[id] = JSON.parse(id) as Values;
      }
      return { ...before, deletes, added: before.added.filter((_, row) => !picked.includes(row)) };
    });
    if (first < addedCount) setSelected(null);
  };

  const changes: ReadonlyArray<DatabaseChange> = [
    ...Object.entries(edits.deletes).map(([, key]) => ({ kind: "delete" as const, key })),
    ...Object.entries(edits.updates)
      .filter(([id]) => !(id in edits.deletes))
      .map(([, update]) => ({ kind: "update" as const, ...update })),
    ...edits.added.map(({ values }) => ({ kind: "insert" as const, values })),
  ];
  const sendEdits = async (apply: boolean) => {
    const answer = await callDatabase(environmentId, connection, {
      op: "edit",
      relation,
      changes,
      apply,
    });
    return answer?.op === "edit" ? answer.statements : null;
  };
  const openReview = () =>
    sendEdits(false).then(setReview, (cause: Error) =>
      showProblem("Could not prepare the changes", cause.message),
    );
  const save = async () => {
    try {
      if ((await sendEdits(true)) === null) return;
      setReview(null);
      setEdits(NO_EDITS);
      reload();
    } catch (cause) {
      showProblem("Nothing was saved", cause instanceof Error ? cause.message : String(cause));
    }
  };

  const follow = ({ row, column }: GridCell) => {
    const values = shown[row]!;
    const key = foreignKeys.find((each) => each.columns.includes(columns[column]!.name));
    if (key === undefined) return;
    props.onOpen(
      key.to,
      key.toColumns.map((name, index) => ({
        column: name,
        operator: "=",
        value: values[at(key.columns[index]!)] ?? "",
      })),
    );
  };

  const add = useAddToChat();
  const pickCells = async (kind: "value" | "rows" | "column", box: GridBox) => {
    if (add === null) return;
    const grid = {
      table: relation.name,
      columns,
      query: null,
      rows: shown.map((row, at) =>
        at < box.top || at > box.bottom
          ? row
          : row.map((value, column) =>
              isClipped({ row: at, column }) ? `${value ?? ""}… (cut off here)` : value,
            ),
      ),
    };
    if (kind === "column") add(pickColumn(grid, box.left, catalog, relation.schema));
    else if (kind === "rows") add(pickRows(grid, box));
    else {
      const original = originalOf(box.top);
      const key = original === undefined ? null : keyOf(original);
      if (key !== null && isClipped({ row: box.top, column: box.left })) {
        const { value } = await askDatabase<"cell">(environmentId, connection, {
          op: "cell",
          relation,
          key,
          column: columns[box.left]!.name,
        }).catch((cause: Error) => {
          showProblem("Could not read the whole value", cause.message);
          return { value: shown[box.top]![box.left]! };
        });
        const whole = shown[box.top]!.map((each, column) => (column === box.left ? value : each));
        add(pickValue({ ...grid, rows: [whole] }, 0, box.left));
      } else add(pickValue(grid, box.top, box.left));
    }
  };

  if (mode === "structure") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <Toolbar label="Table">
          <ModeToggle mode={mode} onChange={setMode} />
        </Toolbar>
        <StructureView
          environmentId={environmentId}
          connection={connection}
          relation={relation}
          onChanged={() => {
            reloadCatalog();
            reload();
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Table">
        <ModeToggle mode={mode} onChange={setMode} />
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={filtering}
          onClick={() => setFiltering(!filtering)}
        >
          <FilterIcon /> Filter
          {filters.length + (where === "" ? 0 : 1) > 0
            ? ` (${filters.length + (where === "" ? 0 : 1)})`
            : ""}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Refresh"
          title="Refresh"
          disabled={loading}
          onClick={() => reload()}
        >
          <RefreshCwIcon />
        </Button>
        {editable ? (
          <>
            <Button
              size="xs"
              variant="ghost"
              disabled={loaded === null}
              onClick={() =>
                setEdits((before) => ({
                  ...before,
                  added: [{ id: randomUUID(), values: {} }, ...before.added],
                }))
              }
            >
              <PlusIcon /> Add row
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={selected === null || (keyColumns?.length ?? 0) === 0}
              onClick={toggleDeleted}
            >
              <Trash2Icon /> Delete
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setImporting(true)}>
              <UploadIcon /> Import
            </Button>
          </>
        ) : null}
        <ExportMenu
          environmentId={environmentId}
          connection={connection}
          name={relation.name}
          relation={relation}
          start={() => ({ kind: "rows", ...query })}
        />
        {add === null || known === undefined || catalog === null ? null : (
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="ghost" />}>
              <MessageSquarePlusIcon /> Add to chat
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem onClick={() => add(pickRelation(catalog, known))}>This table</MenuItem>
              <MenuItem
                disabled={selected === null}
                onClick={() =>
                  selected !== null &&
                  void pickCells("rows", {
                    top: selected.rows[0],
                    bottom: selected.rows[1],
                    left: 0,
                    right: columns.length - 1,
                  })
                }
              >
                Selected rows
                <MenuShortcut>Ctrl+Enter</MenuShortcut>
              </MenuItem>
              <MenuItem
                disabled={selected === null}
                onClick={() =>
                  selected !== null &&
                  void pickCells("value", {
                    top: selected.focus.row,
                    bottom: selected.focus.row,
                    left: selected.focus.column,
                    right: selected.focus.column,
                  })
                }
              >
                Selected value
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {count === null
            ? loading
              ? "Loading…"
              : ""
            : `${count.exact ? "" : "about "}${count.rows.toLocaleString("en")} rows`}
        </span>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Row details"
          aria-pressed={details}
          title="Show the selected row and its whole values"
          onClick={() => setDetails(!details)}
        >
          <PanelRightIcon />
        </Button>
      </Toolbar>
      {filtering ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border px-2 py-1.5">
          {filters.map((filter, index) => (
            <FilterRow
              // The text inside starts over when the filter is another one.
              key={`${index} ${JSON.stringify(filter)}`}
              filter={filter}
              columns={(known?.columns ?? columns).map(({ name }) => name)}
              onChange={(next) =>
                applyFilters(
                  next === null
                    ? filters.filter((_, each) => each !== index)
                    : filters.map((each, other) => (other === index ? next : each)),
                )
              }
            />
          ))}
          <Button
            size="xs"
            variant="ghost"
            disabled={columns.length === 0}
            onClick={() =>
              setFilters([...filters, { column: columns[0]!.name, operator: "=", value: "" }])
            }
          >
            <PlusIcon /> Condition
          </Button>
          <Input
            size="sm"
            className="min-w-60 flex-1"
            aria-label="Condition in SQL"
            placeholder="or in SQL: total > 100 and status = 'paid'"
            defaultValue={where}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              setWhere(event.currentTarget.value);
              reload({ where: event.currentTarget.value });
            }}
          />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        {error !== null ? (
          <Problem text={error} onRetry={() => reload()} />
        ) : loaded === null ? (
          <Loading />
        ) : (
          <DataGrid
            label={relation.name}
            columns={columns}
            rows={shown}
            sort={sort}
            onSort={(column, add) => {
              const before = sort.find((each) => each.column === column);
              const next =
                before === undefined
                  ? { column, descending: false }
                  : before.descending
                    ? null
                    : { column, descending: true };
              const others = add ? sort.filter((each) => each.column !== column) : [];
              const all = next === null ? others : [...others, next];
              setSort(all);
              reload({ sort: all });
            }}
            onNearEnd={() => {
              if (loaded.more && !loading) void load(loaded.rows.length, loaded, query);
            }}
            onSelect={setSelected}
            onPick={add === null ? undefined : (kind, box) => void pickCells(kind, box)}
            onFollow={follow}
            rowState={(row) =>
              row < addedCount ? "added" : (rowKey(row) ?? "") in edits.deletes ? "deleted" : null
            }
            isUnset={({ row, column }) =>
              row < addedCount && !(columns[column]!.name in edits.added[row]!.values)
            }
            isChanged={({ row, column }) => {
              if (row < addedCount) return false;
              const id = rowKey(row);
              return id !== null && columns[column]!.name in (edits.updates[id]?.set ?? {});
            }}
            {...(editable
              ? {
                  onEdit: (cell: GridCell, value: string | null) => edit(cell, value),
                  canEdit: (cell: GridCell) =>
                    cell.row < addedCount || (rowKey(cell.row) !== null && !isClipped(cell)),
                }
              : {})}
          />
        )}
        {details && loaded !== null ? (
          <RowPanel
            environmentId={environmentId}
            connection={connection}
            relation={relation}
            columns={columns}
            row={selected === null ? null : (shown[selected.focus.row] ?? null)}
            column={selected?.focus.column ?? 0}
            rowKey={
              selected === null || originalOf(selected.focus.row) === undefined
                ? null
                : keyOf(originalOf(selected.focus.row)!)
            }
            clipped={selected !== null && isClipped(selected.focus)}
            canEdit={
              editable &&
              selected !== null &&
              (selected.focus.row < addedCount || rowKey(selected.focus.row) !== null)
            }
            referencedBy={
              catalog?.foreignKeys.filter(
                ({ to }) => to.schema === relation.schema && to.name === relation.name,
              ) ?? []
            }
            onEdit={(value, whole) => selected !== null && edit(selected.focus, value, whole)}
            onOpen={props.onOpen}
          />
        ) : null}
      </div>
      {changes.length > 0 ? (
        <div className="flex shrink-0 items-center gap-2 border-t border-border bg-warning/10 px-3 py-1.5 text-xs">
          <span className="flex-1">
            {changes.length} unsaved {changes.length === 1 ? "change" : "changes"}
            {writable ? "" : ". Writes are locked; saving asks to allow them."}
          </span>
          <Button size="xs" variant="ghost" onClick={() => setEdits(NO_EDITS)}>
            Discard
          </Button>
          <Button size="xs" onClick={() => void openReview()}>
            Review and save
          </Button>
        </div>
      ) : editable && keyColumns?.length === 0 ? (
        <p className="shrink-0 border-t border-border px-3 py-1 text-xs text-muted-foreground">
          This table has no primary key, so its rows can only be added here, not changed.
        </p>
      ) : null}
      {review !== null ? (
        <ReviewDialog statements={review} onClose={() => setReview(null)} onSave={save} />
      ) : null}
      {importing && known !== undefined ? (
        <ImportDialog
          environmentId={environmentId}
          connection={connection}
          relation={relation}
          columns={known.columns}
          onClose={(imported) => {
            setImporting(false);
            if (imported) reload();
          }}
        />
      ) : null}
    </div>
  );
}

function ModeToggle(props: {
  readonly mode: "data" | "structure";
  readonly onChange: (mode: "data" | "structure") => void;
}) {
  return (
    <ToggleGroup
      aria-label="Show"
      value={[props.mode]}
      onValueChange={([next]) => next && props.onChange(next as "data" | "structure")}
    >
      <Toggle value="data">
        <Table2Icon /> Data
      </Toggle>
      <Toggle value="structure">
        <ColumnsSettingsIcon /> Structure
      </Toggle>
    </ToggleGroup>
  );
}
