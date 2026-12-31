import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@codepit/client-runtime/environment";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../appearanceFonts";
import { TerminalViewport } from "../components/ThreadTerminalDrawer";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { primaryServerKeybindingsAtom } from "../state/server";
import { terminalEnvironment } from "../state/terminal";
import { useAtomCommand } from "../state/use-atom-command";
import {
  readCodepitState,
  terminalOwnerId,
  type CodepitTerminalTab,
  type CodepitWorkspace,
} from "./codepitStore";
import { useCodepitTerminalContext } from "./terminalToAgent";
import { TerminalVpnNotice } from "./TerminalVpnNotice";

export function WorkspaceTerminalPane(props: {
  readonly workspace: CodepitWorkspace;
  readonly tab: CodepitTerminalTab;
  readonly autoFocus?: boolean;
}) {
  const { workspace, tab } = props;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const openTerminal = useAtomCommand(terminalEnvironment.open, "terminal open");
  const writeTerminal = useAtomCommand(terminalEnvironment.write, "terminal write");
  const ownerId = terminalOwnerId(workspace, tab);
  const threadRef = scopeThreadRef(workspace.environmentId, ownerId);
  const closeTerminal = useAtomCommand(terminalEnvironment.close, "terminal close");
  const [exited, setExited] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const onAddTerminalContext = useCodepitTerminalContext(workspace);
  const cwd = tab.cwd ?? workspace.cwd;

  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- types a template's startup command into the server PTY once
  useEffect(() => {
    const command = tab.startupCommand;
    if (!command) return;
    readCodepitState().updateTab(workspace.id, tab.id, { startupCommand: undefined });
    void (async () => {
      const opened = await openTerminal({
        environmentId: workspace.environmentId,
        input: { threadId: ownerId, terminalId: tab.terminalId, cwd },
      });
      if (opened._tag !== "Success") return;
      await writeTerminal({
        environmentId: workspace.environmentId,
        input: { threadId: ownerId, terminalId: tab.terminalId, data: `${command}\r` },
      });
    })();
  }, [
    openTerminal,
    ownerId,
    tab.id,
    tab.startupCommand,
    tab.terminalId,
    cwd,
    workspace.environmentId,
    workspace.id,
    writeTerminal,
  ]);

  // Its viewer goes first, or it would report the closed shell as one that exited. It comes back to
  // resume a running shell, so the new one has to be there.
  const restart = async () => {
    setRestarting(true);
    const { environmentId } = workspace;
    const terminal = { threadId: ownerId, terminalId: tab.terminalId };
    const closed = await closeTerminal({ environmentId, input: terminal });
    if (closed._tag === "Success") {
      await openTerminal({ environmentId, input: { ...terminal, cwd } });
    }
    setRestarting(false);
  };

  if (restarting) return <div className="flex-1 bg-(--terminal-background)" />;
  if (exited) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        <p>The shell in “{tab.title}” exited.</p>
        <button
          type="button"
          className="rounded-md border border-border px-2 py-1 text-foreground hover:bg-accent"
          onClick={() => setExited(false)}
        >
          Start a new shell
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <TerminalVpnNotice
        threadRef={threadRef}
        terminalId={tab.terminalId}
        cwd={cwd}
        workspaceFolder={workspace.cwd}
        onRestart={() => void restart()}
      />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-(--terminal-background) px-3 py-2">
        <TerminalViewport
          advancedTypography={advancedTypography}
          threadRef={threadRef}
          threadId={ownerId}
          terminalId={tab.terminalId}
          terminalLabel={tab.title}
          cwd={cwd}
          onSessionExited={() => setExited(true)}
          onAddTerminalContext={onAddTerminalContext}
          autoFocus={props.autoFocus ?? true}
          visible
          keybindings={keybindings}
        />
      </div>
    </div>
  );
}
