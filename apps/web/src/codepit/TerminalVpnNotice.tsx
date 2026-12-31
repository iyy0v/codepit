import type { ScopedThreadRef } from "@codepit/contracts/environment";

import { Button } from "../components/ui/button";
import { useEnvironmentQueryData } from "../state/query";
import { useKnownTerminalSessions } from "../state/terminalSessions";
import { codepitVpnLive } from "./codepitRpc";
import { readCodepitState } from "./codepitStore";
import { actOnVpn, networkName, vpnOf } from "./vpnUse";

/** Says when a terminal isn't on the network its workspace chose, or that network is down. */
export function TerminalVpnNotice(props: {
  readonly threadRef: ScopedThreadRef;
  readonly terminalId: string;
  readonly cwd: string;
  readonly workspaceFolder: string;
  readonly onRestart: () => void;
}) {
  const { environmentId, threadId } = props.threadRef;
  const state = useEnvironmentQueryData(codepitVpnLive({ environmentId, input: {} }));
  const summary = useKnownTerminalSessions({ environmentId, threadId })?.find(
    ({ target }) => target.terminalId === props.terminalId,
  )?.state.summary;
  if (state === null || summary?.network === undefined || summary.status !== "running") return null;

  const chosen = vpnOf(state, props.cwd, props.workspaceFolder);
  const profile = state.profiles.find(({ id }) => id === chosen);
  let text: string;
  let action: { readonly label: string; readonly run: () => void } | null = null;
  if (summary.network !== chosen) {
    text = `This terminal still uses ${networkName(state, summary.network)}. Restart it to use ${networkName(state, chosen)}.`;
    if (summary.hasRunningSubprocess) text += " That stops what is running in it.";
    action = { label: "Restart terminal", run: props.onRestart };
  } else if (profile === undefined || profile.status === "on") {
    return null;
  } else if (profile.status === "connecting") {
    text = `Connecting to ${profile.name}… This terminal is offline until then.`;
  } else {
    text = `This terminal is offline: ${profile.name} ${profile.status === "login" ? "is waiting for your login" : "isn't connected"}.`;
    action =
      profile.status === "off"
        ? {
            label: "Connect",
            run: () => void actOnVpn(environmentId, { id: profile.id, action: "connect" }),
          }
        : { label: "Open VPN", run: () => readCodepitState().setActiveTool("vpn") };
  }
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-border bg-background px-3 py-1.5 text-xs text-foreground"
    >
      <span className="min-w-0 flex-1">{text}</span>
      {action ? (
        <Button size="xs" variant="outline" onClick={action.run}>
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
