// oxlint-disable react/no-array-index-key -- a file can name two columns the same
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseColumn,
  DatabaseConnection,
  DatabaseRelation,
} from "@codepit/contracts/codepitDatabase";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Label } from "../../components/ui/label";
import { toastManager } from "../../components/ui/toast";
import { randomUUID } from "../../lib/utils";
import { callDatabase } from "./databaseClient";
import { Choice } from "./DatabaseParts";
import type { GridRow } from "./DataGrid";
import { type ImportedRows, readRows } from "./readRows";

const PART = 1_000;
const SKIP = "\u0000skip";

/** Adds the rows of a CSV or JSON file: all of them, or none when one doesn't fit. */
export function ImportDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly relation: DatabaseRelation;
  /** Null for documents, which bring their own fields. */
  readonly columns: ReadonlyArray<DatabaseColumn> | null;
  readonly onClose: (imported: boolean) => void;
}) {
  const { columns, connection, environmentId, relation } = props;
  const [file, setFile] = useState<ImportedRows | null>(null);
  const [mapping, setMapping] = useState<ReadonlyArray<string>>([]);
  const [emptyIsNull, setEmptyIsNull] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  const pick = async (picked: File) => {
    try {
      const read = readRows(picked.name, await picked.text(), columns === null);
      setFile(read);
      setMapping(
        read.columns.map(
          (name) =>
            columns?.find((column) => column.name.toLowerCase() === name.trim().toLowerCase())
              ?.name ?? SKIP,
        ),
      );
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  const used = mapping.flatMap((name, at) => (name === SKIP ? [] : [{ name, at }]));
  const twice = new Set(used.map(({ name }) => name)).size < used.length;
  const run = async () => {
    if (file === null) return;
    const id = randomUUID();
    const names = columns === null ? ["document"] : used.map(({ name }) => name);
    const cells = (row: GridRow) =>
      columns === null
        ? row
        : used.map(({ at }) => {
            const value = row[at] ?? null;
            return value === "" && emptyIsNull ? null : value;
          });
    const send = (step: Parameters<typeof callDatabase>[2] & { op: "import" }) =>
      callDatabase(environmentId, connection, step);
    setDone(0);
    setProblem(null);
    try {
      for (let at = 0; at < file.rows.length; at += PART) {
        const sent = await send({
          op: "import",
          import: id,
          relation,
          step: { kind: "rows", columns: names, rows: file.rows.slice(at, at + PART).map(cells) },
        });
        if (sent === null) {
          setDone(null);
          return;
        }
        setDone(Math.min(file.rows.length, at + PART));
      }
      await send({ op: "import", import: id, relation, step: { kind: "commit" } });
      toastManager.add({
        type: "success",
        title: `Imported ${file.rows.length.toLocaleString("en")} rows into ${relation.name}`,
      });
      props.onClose(true);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setDone(null);
      void send({ op: "import", import: id, relation, step: { kind: "abort" } }).catch(
        () => undefined,
      );
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && done === null && props.onClose(false)}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import into {relation.name}</DialogTitle>
          <DialogDescription>
            {columns === null
              ? "A JSON file with a list of documents, or one document per line."
              : "A CSV file with a header, or a JSON file with a list of objects."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4 text-sm">
            <input
              type="file"
              aria-label="File to import"
              accept=".csv,.tsv,.txt,.json,.jsonl,.ndjson"
              onChange={(event) => {
                const picked = event.currentTarget.files?.[0];
                if (picked) void pick(picked);
              }}
            />
            {problem === null ? null : (
              <p className="break-words whitespace-pre-wrap text-destructive-foreground">
                {problem}
              </p>
            )}
            {file === null ? null : (
              <>
                <p className="text-muted-foreground">
                  {file.rows.length.toLocaleString("en")} rows
                </p>
                {columns === null ? null : (
                  <>
                    <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
                      {file.columns.map((name, at) => (
                        <li key={`${at} ${name}`} className="flex items-center gap-2">
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate">{name}</span>
                            <span className="truncate font-mono text-xs text-muted-foreground">
                              {file.rows
                                .slice(0, 3)
                                .map((row) => row[at] ?? "null")
                                .join(", ")}
                            </span>
                          </span>
                          <Choice
                            label={`Column for ${name}`}
                            value={mapping[at] ?? SKIP}
                            options={[
                              { value: SKIP, label: "Leave out" },
                              ...columns.map((column) => ({
                                value: column.name,
                                label: column.name,
                              })),
                            ]}
                            onPick={(next) =>
                              setMapping(mapping.map((each, index) => (index === at ? next : each)))
                            }
                          />
                        </li>
                      ))}
                    </ul>
                    <Label>
                      <Checkbox
                        checked={emptyIsNull}
                        onCheckedChange={(checked) => setEmptyIsNull(checked)}
                      />
                      Save empty values as null
                    </Label>
                    {twice ? (
                      <p className="text-destructive-foreground">
                        Two columns of the file go to the same column of the table.
                      </p>
                    ) : null}
                  </>
                )}
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" disabled={done !== null} onClick={() => props.onClose(false)}>
            Cancel
          </Button>
          <Button
            disabled={
              file === null ||
              file.rows.length === 0 ||
              done !== null ||
              twice ||
              (columns !== null && used.length === 0)
            }
            onClick={() => void run()}
          >
            {done === null ? "Import" : `${done.toLocaleString("en")} rows…`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
