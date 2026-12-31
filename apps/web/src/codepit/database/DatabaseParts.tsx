// oxlint-disable react/no-array-index-key -- a report is replaced whole, and its rows have no identity
import type { DatabaseConnection, DatabaseReport } from "@codepit/contracts/codepitDatabase";
import { MessageSquarePlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { useAddToChat } from "./databaseChat";
import { LABELS } from "./databaseNames";
import { type Picked, pickReport } from "./databaseReferences";

export function LabelBadge({ label }: Pick<DatabaseConnection, "label">) {
  return (
    <Badge size="sm" variant={LABELS[label].badge}>
      {LABELS[label].text}
    </Badge>
  );
}

export function Toolbar(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div
      role="toolbar"
      aria-label={props.label}
      className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-2 py-1"
    >
      {props.children}
    </div>
  );
}

/** Gives something to the workspace's agent; nothing where there is none. */
export function AddToChatButton(props: {
  readonly label: string;
  readonly pick: () => Picked | null;
  readonly text?: string;
}) {
  const add = useAddToChat();
  if (add === null) return null;
  const run = () => {
    const picked = props.pick();
    if (picked !== null) add(picked);
  };
  return props.text === undefined ? (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={props.label}
      title={props.label}
      onClick={run}
    >
      <MessageSquarePlusIcon />
    </Button>
  ) : (
    <Button size="xs" variant="ghost" title={props.label} onClick={run}>
      <MessageSquarePlusIcon /> {props.text}
    </Button>
  );
}

export function Problem(props: { readonly text: string; readonly onRetry?: () => void }) {
  return (
    <div className="m-auto flex max-w-lg flex-col items-center gap-3 p-6 text-center text-sm">
      <p className="break-words whitespace-pre-wrap text-destructive-foreground select-text">
        {props.text}
      </p>
      {props.onRetry ? (
        <Button size="sm" variant="outline" onClick={props.onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function Loading() {
  return <Spinner className="m-auto" />;
}

/** A select over plain texts. */
export function Choice<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly onPick: (value: T) => void;
  readonly size?: "xs" | "default";
  /** Takes the room there is, and cuts the text off when it needs more. */
  readonly fill?: boolean;
}) {
  return (
    <span className={props.fill ? "flex min-w-0 flex-1" : "inline-flex w-fit shrink-0"}>
      <Select
        value={props.value}
        onValueChange={(value) => value !== null && props.onPick(value as T)}
      >
        <SelectTrigger size={props.size ?? "xs"} aria-label={props.label}>
          <SelectValue>
            {props.options.find(({ value }) => value === props.value)?.label ?? props.label}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup align="start" alignItemWithTrigger={false}>
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </span>
  );
}

export function Report(props: {
  readonly report: DatabaseReport;
  readonly onStop?: ((target: string, disconnect: boolean) => void) | undefined;
}) {
  const { columns, rows, note, stop, title } = props.report;
  const canStop = stop !== null && props.onStop !== undefined;
  const canAdd = useAddToChat() !== null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1 text-sm font-medium">
        {title}
        {rows.length === 0 ? null : (
          <AddToChatButton
            label={`Add "${title}" to chat`}
            pick={() => pickReport(props.report, null)}
          />
        )}
      </h3>
      {note === null ? null : <p className="text-xs text-muted-foreground">{note}</p>}
      {rows.length === 0 ? (
        note === null ? (
          <p className="text-xs text-muted-foreground">Nothing here.</p>
        ) : null
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((name) => (
                  <TableHead key={name}>{name}</TableHead>
                ))}
                {canStop ? <TableHead /> : null}
                {canAdd ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, at) => (
                <TableRow key={at}>
                  {row.map((value, column) => (
                    <TableCell key={column}>
                      <span
                        className="block max-w-md truncate font-mono text-xs select-text"
                        title={value ?? undefined}
                      >
                        {value ?? ""}
                      </span>
                    </TableCell>
                  ))}
                  {canStop ? (
                    <TableCell>
                      {stop[at] == null ? null : (
                        <span className="flex">
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => props.onStop?.(stop[at]!, false)}
                          >
                            Stop query
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost-destructive"
                            onClick={() => props.onStop?.(stop[at]!, true)}
                          >
                            Disconnect
                          </Button>
                        </span>
                      )}
                    </TableCell>
                  ) : null}
                  {canAdd ? (
                    <TableCell>
                      <AddToChatButton
                        label="Add this line to chat"
                        pick={() => pickReport(props.report, at)}
                      />
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
