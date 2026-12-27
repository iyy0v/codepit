// oxlint-disable react/no-array-index-key -- results are replaced whole
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseCatalog,
  DatabaseConnection,
  DatabaseRunResult,
  DatabaseSavedQuery,
} from "@codepit/contracts/codepitDatabase";
import type { SQLNamespace } from "@codemirror/lang-sql";
import { splitSql } from "@codepit/shared/sqlText";
import {
  ChartColumnIcon,
  FileUpIcon,
  HistoryIcon,
  PlayIcon,
  SaveIcon,
  SquareIcon,
  WorkflowIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { toastManager } from "../../components/ui/toast";
import { cn, randomUUID } from "../../lib/utils";
import { readCodepitState } from "../codepitStore";
import { CodeEditor, type CodeEditorHandle } from "./CodeEditor";
import {
  actOnDatabase,
  askDatabase,
  callDatabase,
  loadCatalog,
  onTabClosed,
  showProblem,
  useCatalog,
  useLoaded,
  useTabState,
} from "./databaseClient";
import { useAddToChat } from "./databaseChat";
import { AddToChatButton, Choice, Loading, Problem, Toolbar } from "./DatabaseParts";
import {
  type GridPick,
  pickColumn,
  pickDocument,
  pickQuery,
  pickResult,
  pickRows,
  pickValue,
} from "./databaseReferences";
import { DataGrid } from "./DataGrid";
import { ExportMenu } from "./ExportMenu";
import { PlanView } from "./PlanView";
import { readPlan } from "./queryPlan";
import { ResultChart } from "./ResultChart";

const LIMITS = ["100", "500", "2000", "10000"] as const;
const HINTS = {
  postgres: "select * from …    Ctrl+Enter runs the statement under the cursor",
  mongodb: "db.users.find({ age: { $gt: 30 } }).sort({ name: 1 })    Ctrl+Enter runs it",
  redis: "GET key    One command on each line. Ctrl+Enter runs them",
};

function schemaOf(catalog: DatabaseCatalog | null): SQLNamespace | undefined {
  if (catalog === null) return undefined;
  const schemas: Record<string, Record<string, ReadonlyArray<string>>> = {};
  for (const { schema, name, columns } of catalog.relations) {
    (schemas[schema] ??= {})[name] = columns.map((column) => column.name);
  }
  return schemas;
}

function HistoryDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly onPick: (text: string) => void;
  readonly onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const history = useLoaded(props.connection.id, () =>
    askDatabase<"history">(props.environmentId, props.connection, { op: "history" }),
  );
  const found = (history.data?.entries ?? []).filter(({ text }) =>
    text.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>History of {props.connection.name}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <Input
              autoFocus
              aria-label="Search the history"
              placeholder="Search"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
            {history.error !== null ? <Problem text={history.error} /> : null}
            <ul className="flex max-h-96 flex-col overflow-y-auto">
              {found.slice(0, 100).map((entry) => (
                <li key={`${entry.at} ${entry.text}`}>
                  <button
                    type="button"
                    className="flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-accent"
                    onClick={() => props.onPick(entry.text)}
                  >
                    <span className="line-clamp-3 font-mono text-xs whitespace-pre-wrap">
                      {entry.text}
                    </span>
                    <span className="text-2xs text-muted-foreground">
                      {new Date(entry.at).toLocaleString()} · {entry.ms} ms
                      {entry.failed ? " · failed" : ""}
                      {entry.byAgent ? " · by an agent" : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {history.data !== null && found.length === 0 ? (
              <p className="text-sm text-muted-foreground">No query here yet.</p>
            ) : null}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

const resultTitle = (result: DatabaseRunResult, at: number) => {
  if (result.kind === "error") return `${at + 1}. Error`;
  if (result.kind === "message") return `${at + 1}. ${result.text.split("\n")[0]!.slice(0, 24)}`;
  const count = result.kind === "rows" ? result.rows.length : result.documents.length;
  return `${at + 1}. ${count}${result.more ? "+" : ""} rows`;
};

function ResultBody(props: { readonly result: DatabaseRunResult; readonly chart: boolean }) {
  const { result } = props;
  const add = useAddToChat();
  switch (result.kind) {
    case "error":
      return (
        <div className="flex flex-1 flex-col gap-2 overflow-auto p-4 text-sm select-text">
          <p className="whitespace-pre-wrap text-destructive-foreground">{result.message}</p>
          {result.hint === null ? null : (
            <p className="whitespace-pre-wrap text-muted-foreground">{result.hint}</p>
          )}
        </div>
      );
    case "message":
      return (
        <pre className="flex-1 overflow-auto p-4 font-mono text-xs whitespace-pre-wrap select-text">
          {result.text}
        </pre>
      );
    case "documents":
      return (
        <div className="flex flex-1 flex-col gap-2 overflow-auto p-3">
          {result.documents.map((document, at) => (
            <div key={at} className="relative shrink-0">
              <pre className="overflow-x-auto rounded-md border border-border bg-muted/30 p-2 font-mono text-xs select-text">
                {prettyDocument(document)}
              </pre>
              <span className="absolute top-1 right-1">
                <AddToChatButton
                  label="Add this document to chat"
                  pick={() => pickDocument("result", document)}
                />
              </span>
            </div>
          ))}
        </div>
      );
    case "rows": {
      const plan =
        result.columns.length === 1 && result.columns[0]!.name === "QUERY PLAN"
          ? readPlan(result.rows[0]?.[0] ?? "")
          : null;
      if (plan !== null) return <PlanView plan={plan} />;
      return props.chart ? (
        <ResultChart columns={result.columns} rows={result.rows} />
      ) : (
        <DataGrid
          label="Result"
          columns={result.columns}
          rows={result.rows}
          onPick={
            add === null
              ? undefined
              : (kind, box) => {
                  const grid: GridPick = {
                    table: null,
                    columns: result.columns,
                    rows: result.rows,
                    query: result.statement,
                  };
                  add(
                    kind === "rows"
                      ? pickRows(grid, box)
                      : kind === "value"
                        ? pickValue(grid, box.top, box.left)
                        : pickColumn(grid, box.left, null, null),
                  );
                }
          }
        />
      );
    }
  }
}

/** Extended JSON keeps large numbers in quotes, so this changes none. */
export const prettyDocument = (text: string) => JSON.stringify(JSON.parse(text), null, 2);

export function QueryView(props: {
  readonly workspaceId: string;
  readonly tabId: string;
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
  readonly text: string;
  readonly saved: DatabaseSavedQuery | null;
}) {
  const { connection, environmentId, tabId, workspaceId } = props;
  const { engine } = connection.target;
  const isSql = engine === "postgres";
  const { catalog } = useCatalog(environmentId, connection);
  const [results, setResults] = useTabState<ReadonlyArray<DatabaseRunResult>>(tabId, "results", []);
  const [shown, setShown] = useTabState(tabId, "shown", 0);
  const [transaction, setTransaction] = useTabState(tabId, "transaction", false);
  const [running, setRunning] = useTabState<string | null>(tabId, "running", null);
  const [limit, setLimit] = useTabState<(typeof LIMITS)[number]>(tabId, "limit", "500");
  const [problem, setProblem] = useTabState<string | null>(tabId, "problem", null);
  const [chart, setChart] = useTabState(tabId, "chart", false);
  const [history, setHistory] = useState(false);
  const [naming, setNaming] = useState(false);
  const [height, setHeight] = useTabState(tabId, "height", 260);
  // The editor is made anew when the text comes from elsewhere.
  const [start, setStart] = useState({ round: 0, text: props.text });
  const text = useRef(props.text);
  const editor = useRef<CodeEditorHandle>(null);
  const schema = schemaOf(catalog);

  const write = (next: string) => {
    text.current = next;
    readCodepitState().updateTab(workspaceId, tabId, { text: next });
  };

  const run = async (all: boolean, explain: "plan" | "analyze" | null = null) => {
    if (running !== null) return;
    const selection = editor.current?.selection();
    let asked = text.current;
    let from = 0;
    if (selection !== undefined && selection.text !== null) {
      asked = selection.text;
      from = selection.start;
    } else if (!all && isSql && selection !== undefined) {
      const statements = splitSql(text.current);
      const under =
        statements.findLast((statement) => statement.start <= selection.at) ?? statements[0];
      if (under !== undefined) {
        asked = under.text;
        from = under.start;
      }
    }
    if (asked.trim() === "") return;
    const id = randomUUID();
    setRunning(id);
    setProblem(null);
    editor.current?.mark(null);
    onTabClosed(tabId, () => {
      void callDatabase(environmentId, connection, { op: "cancel", run: id }).catch(
        () => undefined,
      );
      void callDatabase(environmentId, connection, { op: "end-session", session: tabId }).catch(
        () => undefined,
      );
    });
    const attempt = async () => {
      const answer = await callDatabase(environmentId, connection, {
        op: "run",
        session: tabId,
        run: id,
        text: asked,
        limit: Number(limit),
        explain,
      });
      if (answer?.op !== "run") return;
      setResults(answer.results);
      setTransaction(answer.transaction);
      // The last one is what the others lead up to, or what went wrong.
      setShown(Math.max(0, answer.results.length - 1));
      const failed = answer.results.at(-1);
      if (failed?.kind === "error" && failed.position !== null) {
        editor.current?.mark(from + failed.position);
      }
      if (isSql && /\b(create|alter|drop)\b/i.test(asked)) {
        void loadCatalog(environmentId, connection).catch(() => undefined);
      }
    };
    await attempt().catch((error: Error) => setProblem(error.message));
    setRunning(null);
  };
  const runText = async (statement: string) => {
    const answer = await callDatabase(environmentId, connection, {
      op: "run",
      session: tabId,
      run: randomUUID(),
      text: statement,
      limit: 1,
      explain: null,
    }).catch((error: Error) => {
      showProblem(`Could not ${statement}`, error.message);
      return null;
    });
    if (answer?.op !== "run") return;
    setTransaction(answer.transaction);
    setResults(answer.results);
    setShown(0);
  };

  const save = async (name: string) => {
    const queryId = props.saved?.id ?? randomUUID();
    const done = await actOnDatabase(environmentId, {
      kind: "save-query",
      id: connection.id,
      queryId,
      name,
      text: text.current,
    });
    if (!done) return;
    setNaming(false);
    readCodepitState().updateTab(workspaceId, tabId, {
      title: name,
      view: { kind: "query", queryId },
    });
    toastManager.add({ type: "success", title: "Query saved" });
  };
  const openFile = async (file: File) => {
    if (file.size > 5_000_000) {
      showProblem("This file is too big for the editor", "Restore large dumps with psql instead.");
      return;
    }
    const content = await file.text();
    write(content);
    setStart({ round: start.round + 1, text: content });
  };

  const result = results[Math.min(shown, results.length - 1)];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Query">
        {running === null ? (
          <Button size="xs" onClick={() => void run(!isSql)}>
            <PlayIcon /> Run
          </Button>
        ) : (
          <Button
            size="xs"
            variant="destructive"
            onClick={() =>
              void callDatabase(environmentId, connection, { op: "cancel", run: running }).catch(
                (error: Error) => showProblem("Could not stop it", error.message),
              )
            }
          >
            <SquareIcon /> Stop
          </Button>
        )}
        {isSql ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={running !== null}
            onClick={() => void run(true)}
          >
            Run all
          </Button>
        ) : null}
        {engine === "redis" ? null : (
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="ghost" disabled={running !== null} />}>
              <WorkflowIcon /> Explain
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem onClick={() => void run(false, "plan")}>Show the plan</MenuItem>
              <MenuItem onClick={() => void run(false, "analyze")}>
                Run it and measure each step
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
        <Popover open={naming} onOpenChange={setNaming}>
          <PopoverTrigger render={<Button size="xs" variant="ghost" />}>
            <SaveIcon /> Save
          </PopoverTrigger>
          <PopoverPopup align="start">
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const name = new FormData(event.currentTarget).get("name");
                if (typeof name === "string" && name.trim() !== "") void save(name.trim());
              }}
            >
              <Input
                autoFocus
                name="name"
                aria-label="Name of the query"
                placeholder="Name"
                defaultValue={props.saved?.name ?? ""}
              />
              <Button type="submit">Save</Button>
            </form>
          </PopoverPopup>
        </Popover>
        <AddToChatButton
          label="Add the query to chat"
          text="Add to chat"
          pick={() => {
            const asked = editor.current?.selection().text ?? text.current;
            return asked.trim() === ""
              ? null
              : pickQuery(asked, asked === text.current ? (props.saved?.name ?? null) : null);
          }}
        />
        <Button size="xs" variant="ghost" onClick={() => setHistory(true)}>
          <HistoryIcon /> History
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = ".sql,.txt,.js,.redis";
            input.onchange = () => {
              const [file] = input.files ?? [];
              if (file) void openFile(file);
            };
            input.click();
          }}
        >
          <FileUpIcon /> Open file
        </Button>
        {transaction ? (
          <span className="flex items-center gap-1 rounded-md bg-warning/16 px-2 text-xs text-warning-foreground">
            Transaction open
            <Button size="xs" variant="ghost" onClick={() => void runText("commit")}>
              Commit
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void runText("rollback")}>
              Roll back
            </Button>
          </span>
        ) : null}
        <span className="ml-auto flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground">
          Up to
          <Choice
            label="Rows to read"
            value={limit}
            options={LIMITS.map((value) => ({ value, label: `${value} rows` }))}
            onPick={setLimit}
          />
        </span>
      </Toolbar>
      <div className="relative flex shrink-0 flex-col" style={{ height }}>
        <CodeEditor
          key={start.round}
          label={`Query on ${connection.name}`}
          initial={start.text}
          language={isSql ? "sql" : "plain"}
          schema={schema}
          hint={HINTS[engine]}
          handle={editor}
          onChange={write}
          onRun={(all) => void run(all || !isSql)}
          onSave={() => (props.saved === null ? setNaming(true) : void save(props.saved.name))}
        />
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the editor"
          className="absolute inset-x-0 -bottom-1 z-10 h-2 cursor-row-resize touch-none hover:bg-ring/40"
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={(event) => {
            if (event.buttons !== 1) return;
            const { top } = event.currentTarget.parentElement!.getBoundingClientRect();
            setHeight(
              Math.round(Math.min(window.innerHeight - 220, Math.max(80, event.clientY - top))),
            );
          }}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col border-t border-border">
        {results.length > 0 && result !== undefined ? (
          <div className="flex min-h-8 shrink-0 items-center gap-1 border-b border-border px-2 text-xs">
            <div role="tablist" aria-label="Results" className="flex min-w-0 gap-1 overflow-x-auto">
              {results.map((each, at) => (
                <button
                  key={at}
                  type="button"
                  role="tab"
                  aria-selected={at === shown}
                  title={each.statement}
                  className={cn(
                    "shrink-0 cursor-pointer rounded-md px-2 py-1 text-muted-foreground hover:text-foreground",
                    at === shown && "bg-accent text-foreground",
                    each.kind === "error" && "text-destructive-foreground",
                  )}
                  onClick={() => setShown(at)}
                >
                  {resultTitle(each, at)}
                </button>
              ))}
            </div>
            <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
              {result.ms} ms
              {(result.kind === "rows" || result.kind === "documents") && result.more
                ? " · more rows are left"
                : ""}
            </span>
            <AddToChatButton
              label="Add the query and this result to chat"
              pick={() => pickResult(result)}
            />
            {result.kind === "rows" ? (
              <Button
                size="xs"
                variant="ghost"
                aria-pressed={chart}
                onClick={() => setChart(!chart)}
              >
                <ChartColumnIcon /> {chart ? "Table" : "Chart"}
              </Button>
            ) : null}
            {result.kind === "rows" || result.kind === "documents" ? (
              <ExportMenu
                environmentId={environmentId}
                connection={connection}
                name={props.saved?.name ?? "query"}
                relation={null}
                formats={result.kind === "rows" ? ["csv", "json", "sql"] : ["json"]}
                start={() => ({ kind: "text", text: result.statement })}
              />
            ) : null}
          </div>
        ) : null}
        {running !== null ? (
          <Loading />
        ) : problem !== null ? (
          <Problem text={problem} />
        ) : result === undefined ? (
          <p className="m-auto text-sm text-muted-foreground">Results show up here.</p>
        ) : (
          <div className="flex min-h-0 flex-1" key={`${shown} ${result.ms}`}>
            <ResultBody result={result} chart={chart} />
          </div>
        )}
      </div>
      {history ? (
        <HistoryDialog
          environmentId={environmentId}
          connection={connection}
          onClose={() => setHistory(false)}
          onPick={(picked) => {
            setHistory(false);
            editor.current?.insert(picked);
          }}
        />
      ) : null}
    </div>
  );
}
