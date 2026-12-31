import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import {
  type MailAccount,
  type MailActInput,
  type MailAgentAccess,
  mailAccountOf,
  type MailState,
} from "@codepit/contracts/codepitMail";
import { ArrowLeftIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { cn } from "../../lib/utils";
import { Choice } from "../database/DatabaseParts";
import { AccountDialog } from "./AccountDialog";
import { actOnMail } from "./mailClient";

const INHERIT = "inherit";
const NONE = "none";

export const MAIL_STATUS: Record<MailAccount["status"], { label: string; dot: string }> = {
  off: { label: "Disconnected", dot: "bg-muted-foreground/40" },
  connecting: { label: "Connecting…", dot: "bg-warning" },
  on: { label: "Connected", dot: "bg-success" },
  failed: { label: "Not connected", dot: "bg-destructive" },
};

const ACCESS: ReadonlyArray<{
  readonly value: MailAgentAccess;
  readonly label: string;
  /** What allowing it means, on top of the ones before. */
  readonly means: string;
}> = [
  { value: "off", label: "Agents can't use it", means: "" },
  {
    value: "read",
    label: "Agents can read",
    means:
      "Agents in the workspaces that use this account can search and read all of its email, old and new. What they read is sent to their AI provider.",
  },
  {
    value: "ask",
    label: "Agents can read, and send with your OK",
    means: "They can also write emails. Each one waits here until you send, change or refuse it.",
  },
  {
    value: "send",
    label: "Agents can read and send",
    means:
      "They can also send emails from your address without asking you. An email they read could try to trick them into that.",
  },
];
const rank = (access: MailAgentAccess) => ACCESS.findIndex(({ value }) => value === access);

function AgentAccess(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
}) {
  const { account, environmentId } = props;
  const [asked, setAsked] = useState<MailAgentAccess | null>(null);
  const set = (access: MailAgentAccess) => {
    setAsked(null);
    void actOnMail(environmentId, { kind: "agents", id: account.id, access });
  };
  return (
    <div className="flex flex-col gap-2 pb-2 text-xs text-muted-foreground">
      <Choice
        label={`What agents may do with ${account.address}`}
        value={asked ?? account.agents}
        options={ACCESS}
        // Taking something away needs no second look.
        onPick={(access) => (rank(access) > rank(account.agents) ? setAsked(access) : set(access))}
      />
      {asked === null ? null : (
        <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/8 p-2">
          {ACCESS.slice(1, rank(asked) + 1).map(({ means, value }) => (
            <p key={value}>{means}</p>
          ))}
          <p>Only allow this when nothing in this mailbox is confidential.</p>
          <div className="flex gap-2">
            <Button size="xs" onClick={() => set(asked)}>
              Allow
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setAsked(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function AccountRow(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
  readonly onEdit: () => void;
}) {
  const { account, environmentId } = props;
  const [removing, setRemoving] = useState(false);
  const status = MAIL_STATUS[account.status];
  const idle = account.status === "off" || account.status === "failed";
  return (
    <li className="flex list-none flex-col rounded-md px-2 hover:bg-sidebar-row-hover/50">
      <div className="flex min-w-0 items-center gap-1.5 py-1.5">
        <span className={cn("size-2 shrink-0 rounded-full", status.dot)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm text-sidebar-foreground" title={account.address}>
            {account.address}
          </span>
          <span className="text-2xs text-muted-foreground">
            {status.label}
            {account.status === "on" ? ` · ${account.unread} unread` : ""}
          </span>
        </div>
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            void actOnMail(environmentId, {
              kind: idle ? "connect" : "disconnect",
              id: account.id,
            })
          }
        >
          {idle ? "Connect" : "Disconnect"}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={`Edit ${account.address}`}
          onClick={props.onEdit}
        >
          <PencilIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost-destructive"
          aria-label={`Remove ${account.address}`}
          onClick={() => setRemoving(!removing)}
        >
          <Trash2Icon />
        </Button>
      </div>
      {account.detail === null ? null : (
        <p className="pb-1.5 text-xs break-words text-muted-foreground">{account.detail}</p>
      )}
      <AgentAccess environmentId={environmentId} account={account} />
      {removing ? (
        <div className="flex flex-col gap-2 pb-2 text-xs text-muted-foreground">
          <p>
            Remove {account.address} and its saved password from Codepit? Its email stays with your
            provider.
          </p>
          <div className="flex gap-2">
            <Button
              size="xs"
              variant="destructive"
              onClick={() => void actOnMail(environmentId, { kind: "remove", id: account.id })}
            >
              Remove
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setRemoving(false)}>
              Keep
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function AccountPicker(props: {
  readonly label: string;
  readonly value: string;
  readonly accounts: MailState["accounts"];
  /** What inheriting comes down to; left out where there is nothing to inherit from. */
  readonly inherited?: string;
  readonly onPick: (use: Extract<MailActInput, { kind: "assign" }>["use"]) => void;
}) {
  const options = [
    ...(props.inherited === undefined
      ? []
      : [{ value: INHERIT, label: `Default (${props.inherited})` }]),
    { value: NONE, label: "No email" },
    ...props.accounts.map(({ address, id }) => ({ value: id, label: address })),
  ];
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{props.label}</span>
      <Select
        value={props.value}
        onValueChange={(value) => {
          if (value === null) return;
          props.onPick(
            value === INHERIT || value === NONE ? { kind: value } : { kind: "account", id: value },
          );
        }}
      >
        <SelectTrigger aria-label={props.label} size="sm">
          <SelectValue>
            {options.find((option) => option.value === props.value)?.label ?? "No email"}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup align="start" alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

/** Which account each workspace uses, their connections, and what agents may do with them. */
export function MailAccounts(props: {
  readonly environmentId: EnvironmentId;
  readonly state: MailState;
  /** The workspace's folders, its own first; empty without a workspace. */
  readonly folders: ReadonlyArray<string>;
  /** Null while there is nothing to go back to. */
  readonly onBack: (() => void) | null;
}) {
  const { environmentId, folders, onBack, state } = props;
  const [editing, setEditing] = useState<MailAccount | "new" | null>(null);
  const folder = folders[0] ?? null;
  const own = state.folders.find(({ path }) => path === folder?.replace(/(.)\/+$/, "$1"));
  const inherited = mailAccountOf(
    { ...state, folders: state.folders.filter((each) => each !== own) },
    folders,
  );
  const isFirst = state.accounts.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      {onBack === null ? null : (
        <div className="-ml-1 flex">
          <Button size="xs" variant="ghost-muted" onClick={onBack}>
            <ArrowLeftIcon />
            Back to your email
          </Button>
        </div>
      )}
      {isFirst ? null : (
        <section className="flex flex-col gap-3">
          {folder === null ? null : (
            <AccountPicker
              label="This workspace"
              value={own === undefined ? INHERIT : (own.accountId ?? NONE)}
              accounts={state.accounts}
              inherited={inherited?.address ?? "no email"}
              onPick={(use) => void actOnMail(environmentId, { kind: "assign", folder, use })}
            />
          )}
          <AccountPicker
            label="Default for everything else"
            value={state.defaultAccountId ?? NONE}
            accounts={state.accounts}
            onPick={(use) => void actOnMail(environmentId, { kind: "assign", folder: null, use })}
          />
        </section>
      )}
      <section className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Accounts</span>
          {isFirst ? null : (
            <Button size="xs" variant="ghost" onClick={() => setEditing("new")}>
              <PlusIcon />
              Add
            </Button>
          )}
        </div>
        {isFirst ? (
          <div className="flex flex-col items-start gap-3 text-xs text-muted-foreground">
            <p>
              Read and answer email next to your work, and give an email to an agent with one click.
              Each workspace can use an account of its own.
            </p>
            <p>Agents can&apos;t read or send your email unless you allow it here.</p>
            <Button size="sm" onClick={() => setEditing("new")}>
              Add an account
            </Button>
          </div>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {state.accounts.map((account) => (
              <AccountRow
                key={account.id}
                environmentId={environmentId}
                account={account}
                onEdit={() => setEditing(account)}
              />
            ))}
          </ul>
        )}
      </section>
      {editing === null ? null : (
        <AccountDialog
          environmentId={environmentId}
          account={editing === "new" ? null : editing}
          folder={isFirst ? null : folder}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
