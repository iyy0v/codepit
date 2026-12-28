import {
  type CodepitVpnHost,
  codepitVpnHostProblem,
  type CodepitVpnProfile,
  parseCodepitVpnHosts,
} from "@codepit/contracts/codepit";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardPasteIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { randomUUID } from "../../lib/utils";

interface Row {
  readonly id: string;
  readonly address: string;
  /** As typed, with spaces or commas between them. */
  readonly names: string;
}

const emptyRow = (): Row => ({ id: randomUUID(), address: "", names: "" });
const toRow = (host: CodepitVpnHost): Row => ({
  id: randomUUID(),
  address: host.address,
  names: host.names.join(" "),
});
const isBlank = (row: Row) => row.address.trim() === "" && row.names.trim() === "";
const toHost = (row: Row): CodepitVpnHost => ({
  address: row.address.trim(),
  names: row.names.split(/[\s,]+/).filter(Boolean),
});

function PasteLines(props: {
  readonly onAdd: (hosts: ReadonlyArray<CodepitVpnHost>) => void;
  readonly onClose: () => void;
}) {
  const [text, setText] = useState("");
  const found = parseCodepitVpnHosts(text);
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label="Lines of a hosts file"
        autoFocus
        size="sm"
        placeholder={"10.0.0.5  intranet.company.com\n10.0.0.6  git.company.com wiki"}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <div className="flex items-center gap-2">
        <Button size="xs" disabled={found.length === 0} onClick={() => props.onAdd(found)}>
          {found.length === 0 ? "Add" : `Add ${found.length} line${found.length === 1 ? "" : "s"}`}
        </Button>
        <Button size="xs" variant="ghost" onClick={props.onClose}>
          Cancel
        </Button>
        {text.trim() !== "" && found.length === 0 ? (
          <span>No line has an IP address and a name.</span>
        ) : null}
      </div>
    </div>
  );
}

function HostsEditor(props: {
  readonly hosts: ReadonlyArray<CodepitVpnHost>;
  readonly onSave: (hosts: ReadonlyArray<CodepitVpnHost>) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const fieldId = useId();
  const [rows, setRows] = useState<ReadonlyArray<Row>>(() =>
    props.hosts.length === 0 ? [emptyRow()] : props.hosts.map(toRow),
  );
  const [pasting, setPasting] = useState(false);
  const [busy, setBusy] = useState(false);
  // Rows are only judged once the user is done with them.
  const [checked, setChecked] = useState(false);
  const filled = rows.filter((row) => !isBlank(row));
  const hosts = filled.map(toHost);
  const problems = new Map(
    filled.flatMap((row, index) => {
      const problem = codepitVpnHostProblem(hosts, index);
      return problem === null ? [] : [[row.id, problem] as const];
    }),
  );
  const edit = (id: string, patch: Partial<Row>) =>
    setRows(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const save = async () => {
    setChecked(true);
    if (problems.size > 0) return;
    setBusy(true);
    const saved = await props.onSave(hosts);
    setBusy(false);
    if (saved) props.onClose();
  };

  return (
    <form
      className="flex flex-col gap-2 pb-2 text-xs text-muted-foreground"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p>
        Names only this VPN knows. Terminals, Claude sessions, previews, databases and Git on this
        VPN use them right away. Your own browser, Docker and other agents don't.
      </p>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row, index) => {
          const problem = checked ? problems.get(row.id) : undefined;
          const problemId = `${fieldId}-${row.id}`;
          const described = problem ? { "aria-invalid": true, "aria-describedby": problemId } : {};
          return (
            <li key={row.id} className="flex list-none flex-col gap-0.5">
              <div className="flex items-center gap-1.5">
                <div className="w-28 shrink-0">
                  <Input
                    size="sm"
                    aria-label={`IP address ${index + 1}`}
                    placeholder="IP address"
                    spellCheck={false}
                    value={row.address}
                    onChange={(event) => edit(row.id, { address: event.currentTarget.value })}
                    {...described}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <Input
                    size="sm"
                    aria-label={`Host names ${index + 1}`}
                    placeholder="Host names"
                    spellCheck={false}
                    value={row.names}
                    onChange={(event) => edit(row.id, { names: event.currentTarget.value })}
                    {...described}
                  />
                </div>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Remove host ${index + 1}`}
                  onClick={() => setRows(rows.filter((other) => other !== row))}
                >
                  <XIcon />
                </Button>
              </div>
              {problem ? (
                <p id={problemId} className="text-destructive-foreground">
                  {problem}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {pasting ? (
        <PasteLines
          onAdd={(found) => {
            setRows([...filled, ...found.map(toRow)]);
            setPasting(false);
          }}
          onClose={() => setPasting(false)}
        />
      ) : (
        <div className="flex gap-1">
          <Button size="xs" variant="ghost" onClick={() => setRows([...rows, emptyRow()])}>
            <PlusIcon />
            Add host
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setPasting(true)}>
            <ClipboardPasteIcon />
            Paste lines
          </Button>
        </div>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="xs" disabled={busy}>
          Save hosts
        </Button>
        <Button size="xs" variant="ghost" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The names a VPN adds to the hosts file of what runs on it. */
export function VpnHosts(props: {
  readonly profile: CodepitVpnProfile;
  readonly onSave: (hosts: ReadonlyArray<CodepitVpnHost>) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const { hosts } = props.profile;
  if (hosts === undefined) return null;
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Hosts of ${props.profile.name}`}
        className="flex cursor-pointer items-center gap-1 pb-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(!open)}
      >
        <Chevron className="size-3.5" />
        Hosts{hosts.length > 0 ? ` (${hosts.length})` : ""}
      </button>
      {open ? (
        <HostsEditor hosts={hosts} onSave={props.onSave} onClose={() => setOpen(false)} />
      ) : null}
    </div>
  );
}
