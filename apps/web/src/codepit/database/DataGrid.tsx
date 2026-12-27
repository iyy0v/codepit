import type { DatabaseResultColumn, DatabaseSort } from "@codepit/contracts/codepitDatabase";
import { ArrowDownIcon, ArrowUpIcon, KeyRoundIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";

import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { showDatabaseMenu } from "./databaseChat";
import type { GridBox } from "./databaseReferences";

/**
 * A table that only draws what is on screen, so its size doesn't matter. Values are the text the
 * database writes; null is SQL's null.
 */

const ROW = 26;
const HEADER = 30;
const NUMBERS = 52;
const OVERSCAN = 6;

export type GridRow = ReadonlyArray<string | null>;
export interface GridColumn extends DatabaseResultColumn {
  readonly primaryKey?: boolean;
  /** Its values lead to rows of another table. */
  readonly link?: string;
}
export interface GridCell {
  readonly row: number;
  readonly column: number;
}
interface Selection {
  readonly anchor: GridCell;
  readonly focus: GridCell;
}

const isNumeric = (type: string) =>
  /^(smallint|integer|bigint|numeric|real|double|decimal|int\d?|float\d?|money|oid)/i.test(type);

function measure(column: GridColumn, index: number, rows: ReadonlyArray<GridRow>) {
  let longest = column.name.length + Math.min(12, column.type.length) + (column.primaryKey ? 3 : 1);
  for (const row of rows.slice(0, 60)) longest = Math.max(longest, row[index]?.length ?? 4);
  return Math.round(Math.min(360, Math.max(64, longest * 7.4 + 22)));
}

const asTsv = (rows: ReadonlyArray<GridRow>) =>
  rows
    .map((row) =>
      row
        .map((value) =>
          value !== null && /[\t\n"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value,
        )
        .join("\t"),
    )
    .join("\n");

export function DataGrid(props: {
  readonly label: string;
  readonly columns: ReadonlyArray<GridColumn>;
  readonly rows: ReadonlyArray<GridRow>;
  /** The number of the first row, counted from 1. */
  readonly firstRow?: number;
  readonly sort?: ReadonlyArray<DatabaseSort>;
  readonly onSort?: (column: string, add: boolean) => void;
  readonly onNearEnd?: () => void;
  readonly onSelect?: (cells: {
    readonly focus: GridCell;
    readonly rows: [number, number];
  }) => void;
  readonly onFollow?: (cell: GridCell) => void;
  readonly onEdit?: (cell: GridCell, value: string | null) => void;
  readonly canEdit?: (cell: GridCell) => boolean;
  readonly rowState?: (row: number) => "added" | "deleted" | null;
  readonly isChanged?: (cell: GridCell) => boolean;
  /** Offers what is selected to the agent: by right-click, or Ctrl+Enter for the selected rows. */
  readonly onPick?: ((kind: "value" | "rows" | "column", box: GridBox) => void) | undefined;
  /** Its value isn't set, so the database fills it in. */
  readonly isUnset?: (cell: GridCell) => boolean;
}) {
  const { columns, rows } = props;
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, width: 800, height: 600 });
  const [resized, setResized] = useState<Readonly<Record<string, number>>>({});
  const [selection, setSelection] = useState<Selection | null>(null);
  const [editing, setEditing] = useState<{ readonly cell: GridCell; readonly text: string } | null>(
    null,
  );
  const dragging = useRef(false);

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- only the browser knows the size
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const read = () =>
      setView({
        top: element.scrollTop,
        left: element.scrollLeft,
        width: element.clientWidth,
        height: element.clientHeight,
      });
    return observeResize(element, read);
  }, []);

  const widths = columns.map(
    (column, index) => resized[`${index}:${column.name}`] ?? measure(column, index, rows),
  );
  const starts: number[] = [];
  let total = NUMBERS;
  for (const width of widths) {
    starts.push(total);
    total += width;
  }

  const firstRow = Math.max(0, Math.floor(view.top / ROW) - OVERSCAN);
  const lastRow = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + OVERSCAN);
  const shownColumns = columns.flatMap((_, index) =>
    starts[index]! + widths[index]! > view.left && starts[index]! < view.left + view.width
      ? [index]
      : [],
  );

  const reveal = ({ row, column }: GridCell) => {
    const element = scroller.current;
    if (element === null) return;
    const top = row * ROW;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW + HEADER > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + ROW + HEADER - element.clientHeight;
    }
    const left = starts[column]!;
    if (left - NUMBERS < element.scrollLeft) element.scrollLeft = left - NUMBERS;
    else if (left + widths[column]! > element.scrollLeft + element.clientWidth) {
      element.scrollLeft = left + widths[column]! - element.clientWidth;
    }
  };
  const select = (focus: GridCell, extend: boolean) => {
    const next = { anchor: extend && selection !== null ? selection.anchor : focus, focus };
    setSelection(next);
    props.onSelect?.({
      focus,
      rows: [Math.min(next.anchor.row, focus.row), Math.max(next.anchor.row, focus.row)],
    });
  };

  const box =
    selection === null
      ? null
      : {
          top: Math.min(selection.anchor.row, selection.focus.row),
          bottom: Math.max(selection.anchor.row, selection.focus.row),
          left: Math.min(selection.anchor.column, selection.focus.column),
          right: Math.max(selection.anchor.column, selection.focus.column),
        };

  const startEdit = (cell: GridCell, text?: string) => {
    if (props.onEdit === undefined || props.canEdit?.(cell) === false) return;
    setEditing({ cell, text: text ?? rows[cell.row]?.[cell.column] ?? "" });
  };
  const finishEdit = (save: boolean) => {
    if (editing === null) return;
    const before = rows[editing.cell.row]?.[editing.cell.column] ?? null;
    if (save && editing.text !== (before ?? "")) props.onEdit?.(editing.cell, editing.text);
    setEditing(null);
    scroller.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (editing !== null || selection === null) return;
    const { row, column } = selection.focus;
    const page = Math.max(1, Math.floor(view.height / ROW) - 2);
    const command = event.ctrlKey || event.metaKey;
    const moves: Record<string, GridCell> = {
      ArrowUp: { row: command ? 0 : row - 1, column },
      ArrowDown: { row: command ? rows.length - 1 : row + 1, column },
      ArrowLeft: { row, column: command ? 0 : column - 1 },
      ArrowRight: { row, column: command ? columns.length - 1 : column + 1 },
      PageUp: { row: row - page, column },
      PageDown: { row: row + page, column },
      Home: { row: command ? 0 : row, column: 0 },
      End: { row: command ? rows.length - 1 : row, column: columns.length - 1 },
      Tab: { row, column: column + (event.shiftKey ? -1 : 1) },
    };
    const move = moves[event.key];
    if (move !== undefined) {
      const next = {
        row: Math.min(rows.length - 1, Math.max(0, move.row)),
        column: Math.min(columns.length - 1, Math.max(0, move.column)),
      };
      // At the edge, Tab leaves the table.
      if (event.key === "Tab" && next.column === column) return;
      event.preventDefault();
      select(next, event.shiftKey && event.key !== "Tab");
      reveal(next);
      return;
    }
    if (command && event.key.toLowerCase() === "c" && box !== null) {
      event.preventDefault();
      copy(box);
      return;
    }
    if (command && event.key.toLowerCase() === "a") {
      event.preventDefault();
      setSelection({
        anchor: { row: 0, column: 0 },
        focus: { row: rows.length - 1, column: columns.length - 1 },
      });
      props.onSelect?.({ focus: selection.focus, rows: [0, rows.length - 1] });
      return;
    }
    if (command && event.key === "Enter" && box !== null && props.onPick !== undefined) {
      event.preventDefault();
      props.onPick("rows", { ...box, left: 0, right: columns.length - 1 });
      return;
    }
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      startEdit(selection.focus);
    } else if (event.key === "Backspace" || event.key === "Delete") {
      if (props.onEdit !== undefined && props.canEdit?.(selection.focus) !== false) {
        event.preventDefault();
        props.onEdit(selection.focus, null);
      }
    } else if (event.key.length === 1 && !command && !event.altKey) {
      event.preventDefault();
      startEdit(selection.focus, event.key);
    }
  };

  const startResize = (event: PointerEvent<HTMLElement>, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const from = event.clientX - widths[index]!;
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = (move) =>
      setResized((all) => ({
        ...all,
        [`${index}:${columns[index]!.name}`]: Math.min(1_200, Math.max(40, move.clientX - from)),
      }));
    handle.onpointerup = () => {
      handle.onpointermove = null;
      handle.onpointerup = null;
    };
  };

  const copy = (area: GridBox) => {
    const copied = rows
      .slice(area.top, area.bottom + 1)
      .map((each) => each.slice(area.left, area.right + 1));
    const only = copied.length === 1 && copied[0]!.length === 1;
    void writeTextToClipboard(only ? (copied[0]![0] ?? "") : asTsv(copied));
  };
  const openMenu = (event: MouseEvent, cell: GridCell) => {
    const { onPick } = props;
    const inside =
      box !== null &&
      cell.row >= box.top &&
      cell.row <= box.bottom &&
      cell.column >= box.left &&
      cell.column <= box.right;
    if (!inside) select(cell, false);
    const area = inside
      ? box
      : { top: cell.row, bottom: cell.row, left: cell.column, right: cell.column };
    const all = { ...area, left: 0, right: columns.length - 1 };
    const many = area.bottom - area.top + 1;
    const some = area.right - area.left + 1;
    const point = { top: cell.row, bottom: cell.row, left: cell.column, right: cell.column };
    const partly = (many > 1 || some > 1) && some < columns.length;
    void showDatabaseMenu(event, [
      ...(onPick === undefined
        ? []
        : [
            { label: "Add value to chat", run: () => onPick("value", point) },
            {
              label: many === 1 ? "Add row to chat" : `Add ${many} rows to chat`,
              run: () => onPick("rows", all),
            },
            ...(partly
              ? [{ label: "Add selection to chat", run: () => onPick("rows", area) }]
              : []),
            {
              label: `Add column ${columns[cell.column]!.name} to chat`,
              run: () => onPick("column", point),
            },
          ]),
      { label: "Copy", run: () => copy(area), separatorBefore: onPick !== undefined },
    ]);
  };

  const cellId = ({ row, column }: GridCell) => `${id}-${row}-${column}`;

  return (
    <div
      ref={scroller}
      role="grid"
      aria-label={props.label}
      aria-rowcount={rows.length + 1}
      aria-colcount={columns.length}
      aria-activedescendant={selection === null ? undefined : cellId(selection.focus)}
      tabIndex={0}
      className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-background font-mono text-xs outline-none select-none"
      onScroll={(event) => {
        const { scrollTop, scrollLeft, clientHeight, clientWidth, scrollHeight } =
          event.currentTarget;
        setView({ top: scrollTop, left: scrollLeft, width: clientWidth, height: clientHeight });
        if (scrollTop + clientHeight > scrollHeight - 40 * ROW) props.onNearEnd?.();
      }}
      onFocus={() => {
        if (selection === null && rows.length > 0 && !dragging.current) {
          select({ row: 0, column: 0 }, false);
        }
      }}
      onKeyDown={onKeyDown}
      onPointerUp={() => {
        dragging.current = false;
      }}
    >
      <div className="relative" style={{ width: total, height: HEADER + rows.length * ROW }}>
        <div
          role="row"
          className="sticky top-0 z-20 border-b border-border bg-muted"
          style={{ height: HEADER }}
        >
          <div
            className="sticky left-0 z-10 h-full border-r border-border bg-muted"
            style={{ width: NUMBERS }}
          />
          {shownColumns.map((index) => {
            const column = columns[index]!;
            const sorted = props.sort?.find((each) => each.column === column.name);
            return (
              <div
                key={index}
                role="columnheader"
                aria-colindex={index + 1}
                aria-sort={
                  sorted === undefined ? "none" : sorted.descending ? "descending" : "ascending"
                }
                className="absolute inset-y-0 border-r border-border"
                style={{ left: starts[index], width: widths[index] }}
                onContextMenu={(event) => {
                  const { onPick } = props;
                  if (onPick === undefined) return;
                  const whole = { top: 0, bottom: rows.length - 1, left: index, right: index };
                  void showDatabaseMenu(event, [
                    {
                      label: `Add column ${column.name} to chat`,
                      run: () => onPick("column", whole),
                    },
                  ]);
                }}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  disabled={props.onSort === undefined}
                  title={`${column.name} · ${column.type}`}
                  className="flex size-full items-center gap-1 px-2 text-left font-medium text-foreground enabled:cursor-pointer enabled:hover:bg-accent"
                  onClick={(event) => props.onSort?.(column.name, event.shiftKey)}
                >
                  {column.primaryKey ? (
                    <KeyRoundIcon className="size-3 shrink-0 text-warning-foreground" />
                  ) : null}
                  <span className="truncate">{column.name}</span>
                  <span className="min-w-0 flex-1 truncate text-2xs font-normal text-muted-foreground">
                    {column.type}
                  </span>
                  {sorted === undefined ? null : sorted.descending ? (
                    <ArrowDownIcon className="size-3 shrink-0" />
                  ) : (
                    <ArrowUpIcon className="size-3 shrink-0" />
                  )}
                </button>
                <span
                  className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none hover:bg-ring/40"
                  onPointerDown={(event) => startResize(event, index)}
                />
              </div>
            );
          })}
        </div>
        {Array.from({ length: Math.max(0, lastRow - firstRow) }, (_, offset) => {
          const row = firstRow + offset;
          const state = props.rowState?.(row) ?? null;
          return (
            <div
              key={row}
              role="row"
              aria-rowindex={row + 2}
              className={cn(
                "absolute left-0 border-b border-border/50",
                state === "added" && "bg-success/10",
                state === "deleted" && "bg-destructive/10 line-through opacity-60",
              )}
              style={{ top: HEADER + row * ROW, height: ROW, width: total }}
            >
              <div
                className="sticky left-0 z-10 flex h-full cursor-pointer items-center justify-end border-r border-border bg-muted px-2 text-2xs text-muted-foreground tabular-nums"
                style={{ width: NUMBERS }}
                onPointerDown={(event) => {
                  scroller.current?.focus();
                  const anchor = event.shiftKey && selection !== null ? selection.anchor.row : row;
                  setSelection({
                    anchor: { row: anchor, column: 0 },
                    focus: { row, column: columns.length - 1 },
                  });
                  props.onSelect?.({
                    focus: { row, column: 0 },
                    rows: [Math.min(anchor, row), Math.max(anchor, row)],
                  });
                }}
              >
                {(props.firstRow ?? 1) + row}
              </div>
              {shownColumns.map((index) => {
                const cell = { row, column: index };
                const value = rows[row]?.[index] ?? null;
                const inside =
                  box !== null &&
                  row >= box.top &&
                  row <= box.bottom &&
                  index >= box.left &&
                  index <= box.right;
                const focused = selection?.focus.row === row && selection.focus.column === index;
                const edited =
                  editing !== null && editing.cell.row === row && editing.cell.column === index;
                const column = columns[index]!;
                return (
                  <div
                    key={index}
                    id={cellId(cell)}
                    role="gridcell"
                    aria-colindex={index + 1}
                    aria-selected={inside}
                    className={cn(
                      "group/cell absolute inset-y-0 flex items-center border-r border-border/50 px-2",
                      isNumeric(column.type) && "justify-end tabular-nums",
                      inside && "bg-primary/12",
                      props.isChanged?.(cell) && "bg-warning/20",
                      focused && "outline-2 -outline-offset-2 outline-ring",
                    )}
                    style={{ left: starts[index], width: widths[index] }}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || edited) return;
                      dragging.current = true;
                      select(cell, event.shiftKey);
                    }}
                    onPointerEnter={(event) => {
                      if (dragging.current && event.buttons === 1) select(cell, true);
                    }}
                    onContextMenu={(event) => openMenu(event, cell)}
                    onDoubleClick={() => startEdit(cell)}
                  >
                    {edited ? (
                      <input
                        autoFocus
                        aria-label={column.name}
                        className="absolute inset-0 z-10 bg-background px-2 outline-2 -outline-offset-2 outline-ring select-text"
                        value={editing.text}
                        onChange={(event) => setEditing({ cell, text: event.currentTarget.value })}
                        onBlur={() => finishEdit(true)}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === "Enter" || event.key === "Tab") {
                            event.preventDefault();
                            finishEdit(true);
                          } else if (event.key === "Escape") finishEdit(false);
                        }}
                      />
                    ) : value === null ? (
                      <span className="text-muted-foreground/60 italic">
                        {props.isUnset?.(cell) ? "default" : "null"}
                      </span>
                    ) : (
                      <span className="truncate whitespace-pre">
                        {column.type === "boolean"
                          ? value.replace(/^t$/, "true").replace(/^f$/, "false")
                          : value.slice(0, 300).replaceAll("\n", "↵")}
                      </span>
                    )}
                    {column.link !== undefined && value !== null && !edited ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={`Open the row in ${column.link}`}
                        title={`Open in ${column.link}`}
                        className="ml-1 hidden shrink-0 cursor-pointer text-muted-foreground group-hover/cell:block hover:text-foreground"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => props.onFollow?.(cell)}
                      >
                        <SquareArrowOutUpRightIcon className="size-3" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
