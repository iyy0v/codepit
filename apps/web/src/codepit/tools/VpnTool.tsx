import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import {
  type CodepitVpnAssignInput,
  type CodepitVpnHost,
  codepitFolderChoice,
  type CodepitVpnLogin as VpnLogin,
  type CodepitVpnProfile,
  type CodepitVpnState,
} from "@codepit/contracts/codepit";
import * as Redacted from "effect/Redacted";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironmentQueryData } from "../../state/query";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import {
  codepitVpnImport,
  codepitVpnInstall,
  codepitVpnLive,
  codepitVpnLogin,
  codepitVpnSetHosts,
} from "../codepitRpc";
import { readCodepitState, type CodepitWorkspace } from "../codepitStore";
import { inside } from "../folders";
import { actOnVpn, chooseVpn, networkName, reportVpnFailure, vpnOf } from "../vpnUse";
import { VpnHosts } from "./VpnHosts";

const INHERIT = "inherit";
const NONE = "none";

async function saveHosts(
  environmentId: EnvironmentId,
  id: string,
  hosts: ReadonlyArray<CodepitVpnHost>,
) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitVpnSetHosts,
    { environmentId, input: { id, hosts } },
    { reportFailure: false },
  );
  if (result._tag === "Failure") reportVpnFailure("Could not save the hosts", result.cause);
  return result._tag === "Success";
}

async function importFile(environmentId: EnvironmentId, file: File) {
  const name = file.name.replace(/\.(?:ovpn|conf)$/i, "").slice(0, 100) || "VPN";
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitVpnImport,
    { environmentId, input: { name, profile: Redacted.make(await file.text()) } },
    { reportFailure: false },
  );
  if (result._tag === "Failure") reportVpnFailure(`Could not import ${file.name}`, result.cause);
}

async function install(environmentId: EnvironmentId) {
  const result = await runAtomCommand(
    appAtomRegistry,
    codepitVpnInstall,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  if (result._tag === "Failure") reportVpnFailure("Could not install it", result.cause);
}

/** Says when a VPN waits for a login, wherever the user is. */
export function useVpnLoginToast(environmentId: EnvironmentId | null) {
  const state = useEnvironmentQueryData(
    environmentId === null ? null : codepitVpnLive({ environmentId, input: {} }),
  );
  const asking = state?.profiles.filter((profile) => profile.login !== null) ?? [];
  const names = asking.map((profile) => profile.name).join(", ");
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- a toast is raised by the server's state, not by an action here
  useEffect(() => {
    if (names === "" || readCodepitState().activeTool === "vpn") return;
    const id = toastManager.add({
      type: "warning",
      title: `${names} needs a login`,
      description: "Its terminals and agents stay offline until then.",
      actionProps: {
        children: "Log in",
        onClick: () => {
          readCodepitState().setActiveTool("vpn");
          toastManager.close(id);
        },
      },
    });
    return () => toastManager.close(id);
  }, [names]);
}

function LoginForm(props: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly login: VpnLogin;
}) {
  const { login } = props;
  const fieldId = useId();
  const [username, setUsername] = useState(login.username ?? "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(login.passwordSaved);
  const [busy, setBusy] = useState(false);
  const isAccount = login.kind === "account" && login.needsPassword;
  const onlyCode = login.codeLabel !== null && (login.passwordSaved || !login.needsPassword);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      codepitVpnLogin,
      {
        environmentId: props.environmentId,
        input: {
          id: props.id,
          username,
          password: password === "" ? null : Redacted.make(password),
          code: login.codeLabel === null ? null : Redacted.make(code.trim()),
          remember,
        },
      },
      { reportFailure: false },
    );
    setBusy(false);
    if (result._tag === "Failure") reportVpnFailure("Could not log in to the VPN", result.cause);
  };

  return (
    <form className="flex flex-col gap-2 pt-1 pb-2" onSubmit={(event) => void submit(event)}>
      {login.refused ? (
        <p className="text-xs text-destructive-foreground">
          The VPN refused the login. Check the {login.codeLabel === null ? "password" : "code"} and
          try again.
        </p>
      ) : null}
      {isAccount ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${fieldId}-user`}>Username</Label>
          <Input
            id={`${fieldId}-user`}
            autoComplete="off"
            required
            value={username}
            onChange={(event) => setUsername(event.currentTarget.value)}
          />
        </div>
      ) : null}
      {login.needsPassword ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${fieldId}-password`}>
            {login.kind === "key" ? "Password of the profile's key" : "Password"}
          </Label>
          <Input
            id={`${fieldId}-password`}
            type="password"
            autoComplete="off"
            required={!login.passwordSaved}
            placeholder={login.passwordSaved ? "Saved" : undefined}
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
          />
        </div>
      ) : null}
      {login.codeLabel !== null ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${fieldId}-code`}>
            {login.codeLabel.replace(/\s*:\s*$/, "") || "Code"}
          </Label>
          <Input
            id={`${fieldId}-code`}
            autoComplete="one-time-code"
            autoFocus={onlyCode}
            required
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
          />
        </div>
      ) : null}
      {isAccount ? (
        <div className="flex flex-col gap-1">
          <Label>
            <Checkbox checked={remember} onCheckedChange={(checked) => setRemember(checked)} />
            Remember the username and password
          </Label>
          <p className="text-xs text-muted-foreground">
            Saved unencrypted on the machine running Codepit. Other programs you run there can read
            it.
          </p>
        </div>
      ) : null}
      <Button type="submit" size="sm" disabled={busy}>
        Log in
      </Button>
    </form>
  );
}

const STATUS: Record<CodepitVpnProfile["status"], { label: string; dot: string }> = {
  off: { label: "Off", dot: "bg-muted-foreground/40" },
  connecting: { label: "Connecting…", dot: "bg-warning" },
  login: { label: "Waiting for your login", dot: "bg-warning" },
  on: { label: "Connected", dot: "bg-success" },
  failed: { label: "Not connected", dot: "bg-destructive" },
};

function ProfileRow(props: {
  readonly environmentId: EnvironmentId;
  readonly profile: CodepitVpnProfile;
  readonly canConnect: boolean;
  /** Whether any folder uses it; connecting it does nothing otherwise. */
  readonly isUsed: boolean;
  /** Has the shown workspace use it; left out when it already does. */
  readonly onUse?: () => void;
}) {
  const { environmentId, profile, onUse } = props;
  const [removing, setRemoving] = useState(false);
  const status = STATUS[profile.status];
  const idle = profile.status === "off" || profile.status === "failed";
  return (
    <li className="flex list-none flex-col rounded-md px-2 hover:bg-sidebar-row-hover/50">
      <div className="flex min-w-0 items-center gap-2 py-1.5">
        <span className={cn("size-2 shrink-0 rounded-full", status.dot)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span
            className="truncate text-sm text-sidebar-foreground"
            title={profile.name}
            dir="auto"
          >
            {profile.name}
          </span>
          <span className="text-2xs text-muted-foreground">
            {status.label}
            {profile.address ? ` · ${profile.address}` : ""}
            {onUse ? " · not used by this workspace" : ""}
          </span>
        </div>
        {onUse ? (
          <Button size="xs" disabled={!props.canConnect} onClick={onUse}>
            Use here
          </Button>
        ) : null}
        {idle && !props.isUsed ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={idle && !props.canConnect}
            onClick={() =>
              void actOnVpn(environmentId, {
                id: profile.id,
                action: idle ? "connect" : "disconnect",
              })
            }
          >
            {idle ? "Connect" : "Disconnect"}
          </Button>
        )}
        <Button
          size="icon-xs"
          variant="ghost-destructive"
          aria-label={`Remove ${profile.name}`}
          onClick={() => setRemoving(!removing)}
        >
          <Trash2Icon />
        </Button>
      </div>
      {profile.detail ? (
        <p className="pb-1.5 text-xs break-words text-muted-foreground">{profile.detail}</p>
      ) : null}
      <VpnHosts profile={profile} onSave={(hosts) => saveHosts(environmentId, profile.id, hosts)} />
      {profile.loginSaved ? (
        <div className="flex items-center justify-between pb-1.5 text-xs text-muted-foreground">
          Username and password saved
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void actOnVpn(environmentId, { id: profile.id, action: "forget-login" })}
          >
            Forget
          </Button>
        </div>
      ) : null}
      {removing ? (
        <div className="flex flex-col gap-2 pb-2 text-xs text-muted-foreground">
          <p>
            Remove {profile.name} with its saved login? Sessions running on it lose their network,
            and its folders go back to the default.
          </p>
          <div className="flex gap-2">
            <Button
              size="xs"
              variant="destructive"
              onClick={() => void actOnVpn(environmentId, { id: profile.id, action: "remove" })}
            >
              Remove
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setRemoving(false)}>
              Keep
            </Button>
          </div>
        </div>
      ) : null}
      {profile.login !== null ? (
        <LoginForm environmentId={environmentId} id={profile.id} login={profile.login} />
      ) : null}
    </li>
  );
}

function VpnPicker(props: {
  readonly label: string;
  readonly value: string;
  readonly profiles: CodepitVpnState["profiles"];
  /** What inheriting comes down to; left out where there is nothing to inherit from. */
  readonly inherited?: string;
  readonly onPick: (use: CodepitVpnAssignInput["use"]) => void;
}) {
  const options = [
    ...(props.inherited === undefined
      ? []
      : [{ value: INHERIT, label: `Default (${props.inherited})` }]),
    { value: NONE, label: "No VPN" },
    ...props.profiles.map((profile) => ({ value: profile.id, label: profile.name })),
  ];
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{props.label}</span>
      <Select
        value={props.value}
        onValueChange={(value) => {
          if (value === null) return;
          props.onPick(
            value === INHERIT || value === NONE ? { kind: value } : { kind: "profile", id: value },
          );
        }}
      >
        <SelectTrigger aria-label={props.label} size="sm">
          <SelectValue>
            {options.find((option) => option.value === props.value)?.label ?? "No VPN"}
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

function Unavailable(props: {
  readonly environmentId: EnvironmentId;
  readonly reason: string;
  readonly offer: CodepitVpnState["install"];
}) {
  const { environmentId, offer } = props;
  const mayInstall = useAtomValue(codepitVpnInstall.permissionAtom(environmentId));
  return (
    <div className="flex flex-col gap-2 text-xs text-muted-foreground">
      <p>{props.reason}</p>
      {offer ? (
        <>
          <Button
            size="sm"
            disabled={offer.running || !mayInstall}
            onClick={() => void install(environmentId)}
          >
            {offer.running ? "Installing…" : `Install ${offer.packages.join(", ")}`}
          </Button>
          <p>
            {offer.running
              ? "The machine running Codepit may be asking for your password on its screen."
              : "Asks for your password on the screen of the machine running Codepit, then runs:"}
          </p>
          {offer.running ? null : (
            <code className="font-mono break-words select-text">{offer.command}</code>
          )}
        </>
      ) : null}
    </div>
  );
}

/** Open terminals keep the network they started with, so they are counted until restarted. */
function OutdatedTerminals(props: {
  readonly state: CodepitVpnState;
  readonly workspace: CodepitWorkspace;
}) {
  const { state, workspace } = props;
  const sessions = useKnownTerminalSessions({
    environmentId: workspace.environmentId,
    threadId: null,
  });
  const outdated = (sessions ?? []).flatMap(({ state: { summary } }) =>
    summary?.status === "running" &&
    summary.network !== undefined &&
    inside(summary.cwd, workspace.cwd) &&
    summary.network !== vpnOf(state, summary.cwd, workspace.cwd)
      ? [summary.network]
      : [],
  );
  if (outdated.length === 0) return null;
  const from = new Set(outdated).size === 1 ? networkName(state, outdated[0]!) : "another network";
  return (
    <p className="text-xs text-foreground">
      {outdated.length === 1
        ? `1 open terminal still uses ${from}. Restart it from its tab.`
        : `${outdated.length} open terminals still use ${from}. Restart them from their tabs.`}{" "}
      Chats switch with your next message.
    </p>
  );
}

/** Codepit: which VPN each workspace uses, and the VPNs' connections and logins. */
export function VpnTool(props: {
  readonly environmentId: EnvironmentId;
  readonly workspace: CodepitWorkspace | null;
}) {
  const { environmentId, workspace } = props;
  const fileInput = useRef<HTMLInputElement>(null);
  const state = useEnvironmentQueryData(codepitVpnLive({ environmentId, input: {} }));
  if (state === null) {
    return <p className="px-3 py-2 text-xs text-muted-foreground">Reading the VPNs…</p>;
  }
  const nameOf = (id: string | null) =>
    state.profiles.find((profile) => profile.id === id)?.name ?? "no VPN";
  const own = workspace
    ? state.folders.find((folder) => folder.path === workspace.cwd.replace(/(.)\/+$/, "$1"))
    : undefined;
  // What the workspace falls back to: a folder above it, else the default.
  const above = workspace
    ? codepitFolderChoice(
        state.folders.filter((folder) => folder !== own),
        workspace.cwd,
      )
    : undefined;
  const inherited = above === undefined ? state.defaultProfileId : above.profileId;
  const usedHere = workspace ? vpnOf(state, workspace.cwd, workspace.cwd) : state.defaultProfileId;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      {state.unavailable !== null ? (
        <Unavailable
          environmentId={environmentId}
          reason={state.unavailable}
          offer={state.install}
        />
      ) : null}
      {state.profiles.length > 0 ? (
        <section className="flex flex-col gap-3">
          {workspace ? (
            <VpnPicker
              label="This workspace"
              value={own === undefined ? INHERIT : (own.profileId ?? NONE)}
              profiles={state.profiles}
              inherited={nameOf(inherited)}
              onPick={(use) => void chooseVpn(environmentId, { folder: workspace.cwd, use })}
            />
          ) : null}
          <VpnPicker
            label="Default for everything else"
            value={state.defaultProfileId ?? NONE}
            profiles={state.profiles}
            onPick={(use) => void chooseVpn(environmentId, { folder: null, use })}
          />
          <p className="text-xs text-muted-foreground">
            {usedHere === null
              ? "Everything here uses this machine's own network."
              : `Everything here goes through ${nameOf(usedHere)}: terminals, chats, Git, databases and browser tabs. While it's off, they have no network. Docker containers still use this machine's own network.`}
          </p>
          {workspace ? <OutdatedTerminals state={state} workspace={workspace} /> : null}
        </section>
      ) : null}
      <section className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">VPNs</span>
          <Button size="xs" variant="ghost" onClick={() => fileInput.current?.click()}>
            <PlusIcon />
            Import
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".ovpn,.conf"
            aria-label="OpenVPN profile"
            className="hidden"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void importFile(environmentId, file);
            }}
          />
        </div>
        {state.profiles.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Import an OpenVPN profile (.ovpn) to give this workspace a VPN of its own. Several can
            be connected at once, each used only by the workspaces you pick.
          </p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {state.profiles.map((profile) => (
              <ProfileRow
                key={profile.id}
                environmentId={environmentId}
                profile={profile}
                canConnect={state.unavailable === null}
                isUsed={
                  profile.id === state.defaultProfileId ||
                  state.folders.some(({ profileId }) => profileId === profile.id)
                }
                {...(workspace && profile.id !== usedHere
                  ? {
                      onUse: () =>
                        void chooseVpn(environmentId, {
                          folder: workspace.cwd,
                          use: { kind: "profile", id: profile.id },
                        }),
                    }
                  : {})}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
