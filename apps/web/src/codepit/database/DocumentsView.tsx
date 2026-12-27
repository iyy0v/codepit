// oxlint-disable react/no-array-index-key -- documents are replaced whole
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseConnection, DatabaseRelation } from "@codepit/contracts/codepitDatabase";
import { PencilIcon, PlusIcon, RefreshCwIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { CodeEditor } from "./CodeEditor";
import {
  askDatabase,
  askUser,
  callDatabase,
  showProblem,
  useTabState,
  useWhenShown,
} from "./databaseClient";
import { AddToChatButton, Loading, Problem, Toolbar } from "./DatabaseParts";
import { pickDocument } from "./databaseReferences";
import { DataGrid } from "./DataGrid";
import { ExportMenu } from "./ExportMenu";
import { ImportDialog } from "./ImportDialog";
import { prettyDocument } from "./QueryView";
import { StructureView } from "./StructureView";

const PAGE = 50;
interface Loaded {
  readonly documents: ReadonlyArray<string>;
  readonly more: boolean;
  readonly total: number | null;
}
const idOf = (document: string) =>
  JSON.stringify((JSON.parse(document) as { readonly _id: unknown })._id);

/** The documents' top fields as columns, for a quick look across many of them. */
function asGrid(documents: ReadonlyArray<string>) {
  const parsed = documents.map(
    (document) => JSON.parse(document) as Readonly<Record<string, unknown>>,
  );
  const names = [...new Set(parsed.flatMap((document) => Object.keys(document)))];
  const show = (value: unknown) => {
    if (value === undefined || value === null) return null;
    if (typeof value !== "object") return String(value);
    const [entry, ...others] = Object.entries(value);
    // Extended JSON such as `{"$oid": "…"}` is a single value.
    return entry !== undefined && others.length === 0 && entry[0].startsWith("$")
      ? typeof entry[1] === "string"
        ? entry[1]
        : JSON.stringify(entry[1])
      : JSON.stringify(value);
  };
  return {
    columns: names.map((name) => ({ name, type: "" })),
    rows: parsed.map((document) => names.map((name) => show(document[name]))),
  };
}

export function DocumentsView(props: {
  readonly tabId: string;
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly relation: DatabaseRelation;
}) {
  const { connection, environmentId, relation, tabId } = props;
  const [mode, setMode] = useTabState<"documents" | "table" | "structure">(
    tabId,
    "mode",
    "documents",
  );
  const [filter, setFilter] = useTabState(tabId, "filter", "");
  const [sort, setSort] = useTabState(tabId, "sort", "");
  const [projection, setProjection] = useTabState(tabId, "projection", "");
  const [loaded, setLoaded] = useTabState<Loaded | null>(tabId, "loaded", null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<{
    readonly was: string | null;
    readonly start: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const draft = useRef("");
  const request = useRef(0);

  const load = async (offset: number) => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const page = await askDatabase<"documents">(environmentId, connection, {
        op: "documents",
        relation,
        filter,
        sort,
        projection,
        offset,
        limit: PAGE,
      });
      if (mine !== request.current) return;
      setLoaded((before) => ({
        documents: [...(offset === 0 ? [] : (before?.documents ?? [])), ...page.documents],
        more: page.more,
        total: page.total,
      }));
      setError(null);
    } catch (cause) {
      if (mine === request.current)
        setError(cause instanceof Error ? cause.message : String(cause));
    }
    if (mine === request.current) setLoading(false);
  };
  useWhenShown(() => {
    // A tab shown again keeps the documents it had.
    if (loaded === null) void load(0);
  });

  const save = async (was: string | null, document: string | null) => {
    try {
      const answer = await callDatabase(environmentId, connection, {
        op: "save-document",
        relation,
        id: was === null ? null : idOf(was),
        document,
        was,
      });
      if (answer === null) return;
      setEditing(null);
      void load(0);
    } catch (cause) {
      showProblem("Nothing was saved", cause instanceof Error ? cause.message : String(cause));
    }
  };
  const remove = async (document: string) => {
    const sure = await askUser({
      connection,
      title: "Delete this document?",
      risks: [`It is removed from ${relation.name} for good.`],
      action: "Delete",
    });
    if (sure !== null) await save(document, null);
  };
  const edit = (was: string | null) => {
    const start = was === null ? "{\n  \n}" : prettyDocument(was);
    draft.current = start;
    setEditing({ was, start });
  };
  // Saving a document that lacks some of its fields would delete them.
  const partial = projection.trim() !== "";

  const field = (
    label: string,
    placeholder: string,
    value: string,
    onChange: (value: string) => void,
  ) => (
    <Input
      size="sm"
      className="min-w-40 flex-1"
      aria-label={label}
      placeholder={`${label}: ${placeholder}`}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
      onKeyDown={(event) => event.key === "Enter" && void load(0)}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Collection">
        <ToggleGroup
          aria-label="Show"
          value={[mode]}
          onValueChange={([next]) => next && setMode(next as typeof mode)}
        >
          <Toggle value="documents">Documents</Toggle>
          <Toggle value="table">Table</Toggle>
          <Toggle value="structure">Structure</Toggle>
        </ToggleGroup>
        <Button size="xs" variant="ghost" disabled={loading} onClick={() => void load(0)}>
          <RefreshCwIcon /> Refresh
        </Button>
        <Button size="xs" variant="ghost" onClick={() => edit(null)}>
          <PlusIcon /> Add document
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setImporting(true)}>
          <UploadIcon /> Import
        </Button>
        <ExportMenu
          environmentId={environmentId}
          connection={connection}
          name={relation.name}
          relation={relation}
          formats={["json"]}
          start={() => ({ kind: "rows", relation, filters: [], where: filter, sort: [] })}
        />
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {loaded?.total == null ? "" : `${loaded.total.toLocaleString("en")} documents`}
        </span>
      </Toolbar>
      {mode === "structure" ? (
        <StructureView
          environmentId={environmentId}
          connection={connection}
          relation={relation}
          onChanged={() => undefined}
        />
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap gap-2 border-b border-border px-2 py-1.5">
            {field("Filter", "{ age: { $gt: 30 } }", filter, setFilter)}
            {field("Sort", "{ name: 1 }", sort, setSort)}
            {field("Fields", "{ name: 1 }", projection, setProjection)}
            <Button size="sm" onClick={() => void load(0)}>
              Find
            </Button>
          </div>
          {error !== null ? (
            <Problem text={error} onRetry={() => void load(0)} />
          ) : loaded === null ? (
            <Loading />
          ) : loaded.documents.length === 0 ? (
            <p className="m-auto text-sm text-muted-foreground">No document matches.</p>
          ) : mode === "table" ? (
            <div className="flex min-h-0 flex-1">
              <DataGrid
                label={relation.name}
                {...asGrid(loaded.documents)}
                onNearEnd={() => {
                  if (loaded.more && !loading) void load(loaded.documents.length);
                }}
              />
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
              {loaded.documents.map((document, at) => (
                <article
                  key={at}
                  className="group/document relative shrink-0 rounded-md border border-border bg-muted/30"
                >
                  <pre className="max-h-96 overflow-auto p-2 pr-24 font-mono text-xs select-text">
                    {prettyDocument(document)}
                  </pre>
                  {partial ? null : (
                    <span className="absolute top-1 right-1 flex opacity-0 group-focus-within/document:opacity-100 group-hover/document:opacity-100">
                      <AddToChatButton
                        label="Add this document to chat"
                        pick={() => pickDocument(relation.name, document)}
                      />
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label="Edit"
                        onClick={() => edit(document)}
                      >
                        <PencilIcon />
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost-destructive"
                        aria-label="Delete"
                        onClick={() => void remove(document)}
                      >
                        <Trash2Icon />
                      </Button>
                    </span>
                  )}
                </article>
              ))}
              {loaded.more ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="self-center"
                  disabled={loading}
                  onClick={() => void load(loaded.documents.length)}
                >
                  Load more
                </Button>
              ) : null}
            </div>
          )}
        </>
      )}
      {editing === null ? null : (
        <Dialog open onOpenChange={(open) => !open && setEditing(null)}>
          <DialogPopup className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {editing.was === null ? `Add to ${relation.name}` : "Edit document"}
              </DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <div className="flex h-96 rounded-md border border-border">
                <CodeEditor
                  label="Document"
                  language="json"
                  initial={editing.start}
                  onChange={(text) => {
                    draft.current = text;
                  }}
                />
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button onClick={() => void save(editing.was, draft.current)}>Save</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
      {importing ? (
        <ImportDialog
          environmentId={environmentId}
          connection={connection}
          relation={relation}
          columns={null}
          onClose={(imported) => {
            setImporting(false);
            if (imported) void load(0);
          }}
        />
      ) : null}
    </div>
  );
}
