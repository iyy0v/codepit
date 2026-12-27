// oxlint-disable react/no-array-index-key -- console lines and entries are only ever read in order
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { DatabaseConnection, DatabaseKey } from "@codepit/contracts/codepitDatabase";
import { splitArguments } from "@codepit/shared/redisText";
import { PencilIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Badge } from "../../components/ui/badge";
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
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import {
  type AnswerOf,
  askDatabase,
  askUser,
  callDatabase,
  showProblem,
  useTabState,
  useWhenShown,
} from "./databaseClient";
import { AddToChatButton, Choice, Loading, Problem, Toolbar } from "./DatabaseParts";
import { pickKey } from "./databaseReferences";

type Detail = AnswerOf<"key">;

const expires = (ttl: number | null) => {
  if (ttl === null) return "never expires";
  if (ttl < 120) return `expires in ${ttl} s`;
  if (ttl < 7_200) return `expires in ${Math.round(ttl / 60)} min`;
  if (ttl < 172_800) return `expires in ${Math.round(ttl / 3_600)} h`;
  return `expires in ${Math.round(ttl / 86_400)} days`;
};

/** The commands that change or remove one entry of a key, or add one. */
const setEntry = (key: DatabaseKey, row: ReadonlyArray<string>, was: ReadonlyArray<string>) => {
  const [first = "", second = ""] = row;
  switch (key.type) {
    case "string":
      // Keeps its expiry time.
      return [["SET", key.name, first, "KEEPTTL"]];
    case "hash":
      return [
        ...(was.length > 0 && was[0] !== first ? [["HDEL", key.name, was[0]!]] : []),
        ["HSET", key.name, first, second],
      ];
    case "list":
      return was.length === 0
        ? [["RPUSH", key.name, second]]
        : [["LSET", key.name, was[0]!, second]];
    case "set":
      return [
        ...(was.length > 0 && was[0] !== first ? [["SREM", key.name, was[0]!]] : []),
        ["SADD", key.name, first],
      ];
    case "zset":
      return [
        ...(was.length > 0 && was[0] !== first ? [["ZREM", key.name, was[0]!]] : []),
        ["ZADD", key.name, second, first],
      ];
    default:
      return [];
  }
};
const removeEntry = (key: DatabaseKey, row: ReadonlyArray<string>) => {
  const command = { hash: "HDEL", set: "SREM", zset: "ZREM", stream: "XDEL" }[key.type];
  return command === undefined ? null : [command, key.name, row[0]!];
};

const NEW_KINDS = ["string", "hash", "list", "set", "zset"] as const;

function EntryDialog(props: {
  readonly title: string;
  readonly columns: ReadonlyArray<string>;
  readonly start: ReadonlyArray<string>;
  readonly fixed: ReadonlyArray<number>;
  readonly onClose: () => void;
  readonly onSave: (row: ReadonlyArray<string>) => void;
}) {
  const [row, setRow] = useState(() => props.columns.map((_, at) => props.start[at] ?? ""));
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            {props.columns.map((name, at) =>
              props.fixed.includes(at) ? null : (
                <div key={name} className="flex flex-col gap-1.5">
                  <Label>{name}</Label>
                  <Textarea
                    aria-label={name}
                    rows={name === "Value" ? 8 : 1}
                    value={row[at]}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setRow(row.map((each, index) => (index === at ? value : each)));
                    }}
                  />
                </div>
              ),
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
          <Button onClick={() => props.onSave(row)}>Save</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Console(props: {
  readonly tabId: string;
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
}) {
  const [lines, setLines] = useTabState<ReadonlyArray<{ command: string; reply: string }>>(
    props.tabId,
    "console",
    [],
  );
  const [text, setText] = useState("");
  const [back, setBack] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- scrolls to what was just added
  useEffect(() => {
    if (lines.length > 0) end.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length]);
  const run = async (event: FormEvent) => {
    event.preventDefault();
    const command = text.trim();
    if (command === "") return;
    const args = splitArguments(command);
    const add = (reply: string) => setLines((all) => [...all.slice(-199), { command, reply }]);
    if (args === null) {
      add("A quote isn't closed.");
      return;
    }
    setText("");
    setBack(0);
    try {
      const answer = await callDatabase(props.environmentId, props.connection, {
        op: "command",
        args,
      });
      if (answer?.op === "command") add(answer.text);
    } catch (error) {
      add(`(error) ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  return (
    <section
      aria-label="Console"
      className="flex h-52 shrink-0 flex-col border-t border-border font-mono text-xs"
    >
      <div className="flex-1 overflow-y-auto p-2 select-text">
        {lines.map((line, at) => (
          <div key={at} className="whitespace-pre-wrap">
            <span className="text-muted-foreground">&gt; {line.command}</span>
            {"\n"}
            {line.reply}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="border-t border-border p-1.5" onSubmit={(event) => void run(event)}>
        <Input
          size="sm"
          aria-label="Redis command"
          autoComplete="off"
          spellCheck={false}
          placeholder="GET key"
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            const next = Math.min(
              lines.length,
              Math.max(0, back + (event.key === "ArrowUp" ? 1 : -1)),
            );
            setBack(next);
            setText(next === 0 ? "" : lines[lines.length - next]!.command);
          }}
        />
      </form>
    </section>
  );
}

export function KeysView(props: {
  readonly tabId: string;
  readonly environmentId: EnvironmentId;
  readonly connection: DatabaseConnection;
}) {
  const { connection, environmentId, tabId } = props;
  const [pattern, setPattern] = useTabState(tabId, "pattern", "");
  const [found, setFound] = useTabState<AnswerOf<"keys"> | null>(tabId, "keys", null);
  const [open, setOpen] = useTabState<string | null>(tabId, "open", null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<ReadonlyArray<string> | null>(null);
  const [adding, setAdding] = useState(false);
  const request = useRef(0);

  const search = async (cursor: string) => {
    const mine = ++request.current;
    setLoading(true);
    // What people type is a part of the name; Redis wants stars around it.
    const asked = /[*?[]/.test(pattern) || pattern === "" ? pattern : `*${pattern}*`;
    try {
      const part = await askDatabase<"keys">(environmentId, connection, {
        op: "keys",
        pattern: asked,
        cursor,
      });
      if (mine !== request.current) return;
      setFound((before) => {
        if (cursor === "0" || before === null) return part;
        const known = new Set(before.keys.map(({ name }) => name));
        return {
          ...part,
          keys: [...before.keys, ...part.keys.filter(({ name }) => !known.has(name))],
        };
      });
      setError(null);
    } catch (cause) {
      if (mine === request.current)
        setError(cause instanceof Error ? cause.message : String(cause));
    }
    if (mine === request.current) setLoading(false);
  };
  const show = async (name: string) => {
    setOpen(name);
    try {
      setDetail(await askDatabase<"key">(environmentId, connection, { op: "key", key: name }));
    } catch (cause) {
      setDetail(null);
      showProblem("Could not read the key", cause instanceof Error ? cause.message : String(cause));
    }
  };
  useWhenShown(() => {
    // A tab shown again keeps the keys it had.
    if (found === null) void search("0");
    if (open !== null) void show(open);
  });

  /** Runs them one after the other; false when one didn't go through. */
  const send = async (commands: ReadonlyArray<ReadonlyArray<string>>) => {
    try {
      for (const args of commands) {
        if ((await callDatabase(environmentId, connection, { op: "command", args })) === null) {
          return false;
        }
      }
      return true;
    } catch (cause) {
      showProblem("Could not change it", cause instanceof Error ? cause.message : String(cause));
      return false;
    }
  };
  const removeKey = async (key: DatabaseKey) => {
    const sure = await askUser({
      connection,
      title: `Delete ${key.name}?`,
      risks: ["The key and everything in it are gone for good."],
      action: "Delete",
    });
    if (sure === null || !(await send([["DEL", key.name]]))) return;
    setDetail(null);
    setOpen(null);
    setFound((before) =>
      before === null
        ? null
        : { ...before, keys: before.keys.filter(({ name }) => name !== key.name) },
    );
  };
  const setExpiry = async (key: DatabaseKey, text: string) => {
    const seconds = text.trim() === "" ? null : Number(text);
    if (seconds !== null && !(Number.isInteger(seconds) && seconds > 0)) return;
    const done = await send([
      seconds === null ? ["PERSIST", key.name] : ["EXPIRE", key.name, String(seconds)],
    ]);
    if (done) await show(key.name);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar label="Keys">
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void search("0");
          }}
        >
          <Input
            size="sm"
            className="w-64"
            aria-label="Search keys"
            placeholder="Search, or a pattern: user:*"
            value={pattern}
            onChange={(event) => setPattern(event.currentTarget.value)}
          />
          <Button type="submit" size="xs" variant="ghost" disabled={loading}>
            <RefreshCwIcon /> Search
          </Button>
        </form>
        <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
          <PlusIcon /> Add key
        </Button>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {found === null ? "" : `${found.total.toLocaleString("en")} keys in all`}
        </span>
      </Toolbar>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-80 shrink-0 flex-col overflow-y-auto border-r border-border p-1">
          {error !== null ? (
            <Problem text={error} onRetry={() => void search("0")} />
          ) : found === null ? (
            <Loading />
          ) : (
            <>
              {found.keys.length === 0 ? (
                <p className="p-2 text-xs text-muted-foreground">No key matches.</p>
              ) : null}
              {found.keys.map((key) => (
                <button
                  key={key.name}
                  type="button"
                  aria-pressed={key.name === open}
                  title={`${key.name} · ${expires(key.ttl)}`}
                  className={cn(
                    "flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left font-mono text-xs hover:bg-accent",
                    key.name === open && "bg-accent",
                  )}
                  onClick={() => void show(key.name)}
                >
                  <span className="min-w-0 flex-1 truncate">{key.name}</span>
                  <Badge size="sm" variant="secondary">
                    {key.type}
                  </Badge>
                </button>
              ))}
              {found.cursor === "0" ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={loading}
                  onClick={() => void search(found.cursor)}
                >
                  Look for more
                </Button>
              )}
            </>
          )}
        </div>
        {detail === null ? (
          <p className="m-auto text-sm text-muted-foreground">Pick a key to see what it holds.</p>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 font-mono text-sm font-medium break-all select-text">
                {detail.key.name}
              </h2>
              <Badge variant="secondary">{detail.key.type}</Badge>
              <span className="text-muted-foreground">
                {detail.length === null
                  ? ""
                  : `${detail.length.toLocaleString("en")} ${detail.key.type === "string" ? "bytes" : "entries"} · `}
                {detail.bytes === null
                  ? ""
                  : `${detail.bytes.toLocaleString("en")} bytes in memory · `}
                {expires(detail.key.ttl)}
              </span>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="Read it again"
                onClick={() => void show(detail.key.name)}
              >
                <RefreshCwIcon />
              </Button>
              <AddToChatButton
                label="Add this key to chat"
                pick={() => pickKey({ ...detail, ...detail.key })}
              />
              <Button
                size="icon-xs"
                variant="ghost-destructive"
                aria-label="Delete the key"
                onClick={() => void removeKey(detail.key)}
              >
                <Trash2Icon />
              </Button>
            </div>
            <form
              key={`${detail.key.name} ${detail.key.ttl}`}
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const ttl = new FormData(event.currentTarget).get("ttl");
                if (typeof ttl === "string") void setExpiry(detail.key, ttl);
              }}
            >
              <Label htmlFor={`${tabId}-ttl`}>Expires in seconds</Label>
              <Input
                id={`${tabId}-ttl`}
                name="ttl"
                size="sm"
                className="w-28"
                inputMode="numeric"
                placeholder="never"
                defaultValue={detail.key.ttl ?? ""}
              />
              <Button type="submit" size="xs" variant="outline">
                Set
              </Button>
            </form>
            {detail.key.type === "string" || detail.key.type === "stream" ? null : (
              <Button
                size="xs"
                variant="outline"
                className="self-start"
                onClick={() => setEditing([])}
              >
                <PlusIcon /> Add entry
              </Button>
            )}
            <table className="w-full border-collapse font-mono">
              <thead>
                <tr className="text-left text-muted-foreground">
                  {detail.columns.map((name) => (
                    <th key={name} className="py-1 pr-3 font-normal">
                      {name}
                    </th>
                  ))}
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {detail.rows.map((row, at) => {
                  const removal = removeEntry(detail.key, row);
                  return (
                    <tr key={at} className="border-t border-border/60 align-top">
                      {row.map((value, column) => (
                        <td
                          key={column}
                          className="py-1 pr-3 break-all whitespace-pre-wrap select-text"
                        >
                          {value}
                        </td>
                      ))}
                      <td className="w-14 py-0.5 text-right whitespace-nowrap">
                        {setEntry(detail.key, row, row).length === 0 ? null : (
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label="Edit"
                            onClick={() => setEditing(row)}
                          >
                            <PencilIcon />
                          </Button>
                        )}
                        {removal === null ? null : (
                          <Button
                            size="icon-xs"
                            variant="ghost-destructive"
                            aria-label="Remove"
                            onClick={() =>
                              void send([removal]).then((done) => {
                                // Without its last entry the key itself is gone.
                                if (done && detail.length === 1) void search("0");
                                else if (done) void show(detail.key.name);
                              })
                            }
                          >
                            <Trash2Icon />
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {detail.length !== null &&
            detail.key.type !== "string" &&
            detail.length > detail.rows.length ? (
              <p className="text-muted-foreground">
                Showing {detail.rows.length} of {detail.length.toLocaleString("en")} entries.
              </p>
            ) : null}
          </div>
        )}
      </div>
      <Console tabId={tabId} environmentId={environmentId} connection={connection} />
      {editing !== null && detail !== null ? (
        <EntryDialog
          title={editing.length === 0 ? `Add to ${detail.key.name}` : `Edit ${detail.key.name}`}
          columns={detail.columns}
          start={editing}
          fixed={detail.key.type === "list" ? [0] : []}
          onClose={() => setEditing(null)}
          onSave={(row) =>
            void send(setEntry(detail.key, row, editing)).then((done) => {
              if (!done) return;
              setEditing(null);
              void show(detail.key.name);
            })
          }
        />
      ) : null}
      {adding ? (
        <NewKey
          onClose={() => setAdding(false)}
          onSave={(key, row) =>
            // One that exists would be overwritten, or fail halfway.
            void callDatabase(environmentId, connection, {
              op: "command",
              args: ["EXISTS", key.name],
            })
              .then(async (answer) => {
                if (answer?.op === "command" && !answer.text.endsWith(" 0")) {
                  showProblem("This key exists already", key.name);
                  return;
                }
                const commands =
                  key.type === "string" ? [["SET", key.name, row[0]!]] : setEntry(key, row, []);
                if (!(await send(commands))) return;
                setAdding(false);
                await Promise.all([search("0"), show(key.name)]);
              })
              .catch((cause: Error) => showProblem("Could not add the key", cause.message))
          }
        />
      ) : null}
    </div>
  );
}

const ENTRY: Record<(typeof NEW_KINDS)[number], ReadonlyArray<string>> = {
  string: ["Value"],
  hash: ["Field", "Value"],
  list: ["Index", "Value"],
  set: ["Member"],
  zset: ["Member", "Score"],
};

function NewKey(props: {
  readonly onClose: () => void;
  readonly onSave: (key: DatabaseKey, row: ReadonlyArray<string>) => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<(typeof NEW_KINDS)[number]>("string");
  const [row, setRow] = useState<ReadonlyArray<string>>(["", ""]);
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            props.onSave({ name, type, ttl: null }, row);
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a key</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex gap-2">
                <Input
                  autoFocus
                  required
                  aria-label="Name of the key"
                  placeholder="Name"
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
                <Choice
                  size="default"
                  label="Type"
                  value={type}
                  options={NEW_KINDS.map((value) => ({ value, label: value }))}
                  onPick={setType}
                />
              </div>
              {ENTRY[type].map((column, at) =>
                column === "Index" ? null : (
                  <Input
                    key={column}
                    aria-label={column}
                    placeholder={column}
                    value={row[at]}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setRow(row.map((each, index) => (index === at ? value : each)));
                    }}
                  />
                ),
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit">Add</Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
