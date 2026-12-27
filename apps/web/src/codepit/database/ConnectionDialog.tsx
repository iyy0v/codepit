import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type {
  DatabaseConnection,
  DatabaseSaveInput,
  DatabaseTarget,
} from "@codepit/contracts/codepitDatabase";
import { DEFAULT_PORT, parseDatabaseUrl } from "@codepit/shared/databaseUrl";
import * as Redacted from "effect/Redacted";
import { useId, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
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
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { databaseSave } from "../codepitRpc";
import { failureText, showProblem } from "./databaseClient";
import { ENGINES, LABELS } from "./databaseNames";
import { Choice } from "./DatabaseParts";

export async function saveConnection(environmentId: EnvironmentId, input: DatabaseSaveInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    databaseSave,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Success") return result.value.id;
  showProblem("Could not save the connection", failureText(result.cause));
  return null;
}

const EMPTY: DatabaseTarget = {
  engine: "postgres",
  host: "localhost",
  port: DEFAULT_PORT.postgres,
  database: "",
  user: "",
  tls: "off",
  srv: false,
  options: "",
  ssh: null,
};

function Field(props: { readonly label: string; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      {props.children(id)}
    </div>
  );
}

/** SQL that makes an account which can only read, whatever a program sends. */
const readerSql = (database: string) => `create role codepit_reader login password 'CHANGE ME';
grant connect on database "${database.replaceAll('"', '""')}" to codepit_reader;
grant usage on schema public to codepit_reader;
grant select on all tables in schema public to codepit_reader;
alter default privileges in schema public grant select on tables to codepit_reader;
alter role codepit_reader set default_transaction_read_only = on;`;

export function ConnectionDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly folder: string;
  /** Null adds one. */
  readonly connection: DatabaseConnection | null;
  readonly onClose: () => void;
}) {
  const { connection } = props;
  const fromProject = connection !== null && connection.source.kind !== "manual";
  const [name, setName] = useState(connection?.name ?? "");
  const [label, setLabel] = useState(connection?.label ?? "development");
  const [agents, setAgents] = useState(connection?.agents ?? "off");
  const [everywhere, setEverywhere] = useState(connection?.folder === null);
  const [target, setTarget] = useState(connection?.target ?? EMPTY);
  const [port, setPort] = useState(String(target.port));
  const [password, setPassword] = useState("");
  const [forget, setForget] = useState(false);
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const change = (patch: Partial<DatabaseTarget>) => setTarget({ ...target, ...patch });

  const paste = (text: string) => {
    setUrl(text);
    const read = parseDatabaseUrl(text);
    if (read === null) return;
    setTarget({ ...read.target, ssh: target.ssh });
    setPort(String(read.target.port));
    setPassword(read.password);
    if (name === "") setName(read.target.database || read.target.host);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const saved = await saveConnection(props.environmentId, {
      id: connection?.id ?? null,
      name: name.trim() || target.database || target.host,
      folder: everywhere ? null : (connection?.folder ?? props.folder),
      label,
      agents,
      target: {
        ...target,
        port: Number(port) || DEFAULT_PORT[target.engine],
        ssh: target.ssh?.trim() || null,
      },
      source: connection?.source ?? { kind: "manual" },
      password: password !== "" ? Redacted.make(password) : forget ? Redacted.make("") : null,
      ...(fromProject && target.database !== connection.target.database
        ? { otherDatabase: target.database }
        : {}),
    });
    setSaving(false);
    if (saved !== null) props.onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-lg">
        <form className="contents" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              {connection === null ? "Add a database" : `Edit ${connection.name}`}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {connection === null ? (
                <Field label="Paste a connection URL, or fill in the rest">
                  {(id) => (
                    <Input
                      id={id}
                      autoFocus
                      autoComplete="off"
                      placeholder="postgres://user:password@host:5432/database"
                      value={url}
                      onChange={(event) => paste(event.currentTarget.value)}
                    />
                  )}
                </Field>
              ) : null}
              <div className="flex gap-3">
                <Field label="Name">
                  {(id) => (
                    <Input
                      id={id}
                      value={name}
                      maxLength={100}
                      placeholder={target.database || target.host}
                      onChange={(event) => setName(event.currentTarget.value)}
                    />
                  )}
                </Field>
                <div className="flex flex-col gap-1.5">
                  <Label>Used for</Label>
                  <Choice
                    size="default"
                    label="Used for"
                    value={label}
                    options={(["development", "staging", "production"] as const).map((value) => ({
                      value,
                      label: LABELS[value].text,
                    }))}
                    onPick={setLabel}
                  />
                </div>
              </div>
              <p className="-mt-2 text-xs text-muted-foreground">
                {label === "development"
                  ? "Development can be changed right away."
                  : label === "staging"
                    ? "Staging only allows reading until you allow writes."
                    : "Production only allows reading until you allow writes by typing the database's name."}
              </p>
              {fromProject ? (
                <p className="text-xs break-all text-muted-foreground">
                  {connection.source.kind === "env"
                    ? `Address and password come from ${connection.source.key} in ${connection.source.path}.`
                    : connection.source.kind === "docker"
                      ? `Address and password come from the container ${connection.source.container}.`
                      : null}
                </p>
              ) : (
                <>
                  <div className="flex gap-3">
                    <div className="flex flex-col gap-1.5">
                      <Label>Kind</Label>
                      <Choice
                        size="default"
                        label="Kind"
                        value={target.engine}
                        options={(["postgres", "mongodb", "redis"] as const).map((value) => ({
                          value,
                          label: ENGINES[value],
                        }))}
                        onPick={(engine) => {
                          if (port === String(DEFAULT_PORT[target.engine])) {
                            setPort(String(DEFAULT_PORT[engine]));
                          }
                          change({ engine, srv: false });
                        }}
                      />
                    </div>
                    <Field label="Host">
                      {(id) => (
                        <Input
                          id={id}
                          required
                          value={target.host}
                          onChange={(event) => change({ host: event.currentTarget.value.trim() })}
                        />
                      )}
                    </Field>
                    <div className="w-24">
                      <Field label="Port">
                        {(id) => (
                          <Input
                            id={id}
                            inputMode="numeric"
                            pattern="\d{1,5}"
                            disabled={target.srv}
                            value={port}
                            onChange={(event) => setPort(event.currentTarget.value)}
                          />
                        )}
                      </Field>
                    </div>
                  </div>
                  <Field label="User">
                    {(id) => (
                      <Input
                        id={id}
                        autoComplete="off"
                        value={target.user}
                        onChange={(event) => change({ user: event.currentTarget.value })}
                      />
                    )}
                  </Field>
                </>
              )}
              <div className="flex gap-3">
                <Field label={target.engine === "redis" ? "Database number" : "Database"}>
                  {(id) => (
                    <Input
                      id={id}
                      value={target.database}
                      onChange={(event) => change({ database: event.currentTarget.value.trim() })}
                    />
                  )}
                </Field>
                <Field label="Password">
                  {(id) => (
                    <Input
                      id={id}
                      type="password"
                      autoComplete="off"
                      placeholder={
                        connection?.passwordSaved && !forget
                          ? "Saved"
                          : fromProject
                            ? "From the project"
                            : ""
                      }
                      value={password}
                      onChange={(event) => setPassword(event.currentTarget.value)}
                    />
                  )}
                </Field>
              </div>
              {connection?.passwordSaved ? (
                <Label>
                  <Checkbox checked={forget} onCheckedChange={(checked) => setForget(checked)} />
                  Forget the saved password
                </Label>
              ) : null}
              {password !== "" ? (
                <p className="text-xs text-muted-foreground">
                  Saved unencrypted on the machine running Codepit. Other programs you run there can
                  read it.
                </p>
              ) : null}
              <div className="flex gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>Encryption</Label>
                  <Choice
                    size="default"
                    label="Encryption"
                    value={target.tls}
                    options={[
                      { value: "off", label: "Off" },
                      { value: "on", label: "On" },
                      { value: "verify", label: "On, and check the certificate" },
                    ]}
                    onPick={(tls) => change({ tls })}
                  />
                </div>
                <Field label="Through SSH (optional)">
                  {(id) => (
                    <Input
                      id={id}
                      placeholder="user@server"
                      value={target.ssh ?? ""}
                      onChange={(event) => change({ ssh: event.currentTarget.value })}
                    />
                  )}
                </Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>Agents</Label>
                <Choice
                  size="default"
                  label="Agents"
                  value={agents}
                  options={[
                    { value: "off", label: "Can't use it" },
                    { value: "read", label: "Can read" },
                    { value: "ask", label: "Can read, and ask you before each change" },
                  ]}
                  onPick={setAgents}
                />
                {agents === "off" ? null : (
                  <p className="text-xs text-muted-foreground">
                    What agents read is sent to their AI provider. This covers Codepit's own
                    database tools: an agent with a terminal can still read a password in your
                    project and connect by itself. Only an account that can't write stops that.
                  </p>
                )}
                {agents !== "off" && target.engine === "postgres" ? (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">SQL for an account that only reads</summary>
                    <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-muted/40 p-2 font-mono select-text">
                      {readerSql(target.database || "database")}
                    </pre>
                  </details>
                ) : null}
              </div>
              <Label>
                <Checkbox
                  checked={everywhere}
                  onCheckedChange={(checked) => setEverywhere(checked)}
                />
                Show in every workspace
              </Label>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
