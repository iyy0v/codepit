import { scopeThreadRef } from "@codepit/client-runtime/environment";
import { AuthTerminalOperateScope } from "@codepit/contracts/auth";
import { ThreadId } from "@codepit/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PlusIcon, SquareTerminalIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { focusTerminal } from "../lib/terminalFocus";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { terminalEnvironment } from "../state/terminal";
import { addTerminalTab, openCodepitTab } from "./codepitNavigation";
import {
  readCodepitState,
  useCodepitStore,
  workspaceTerminalOwnerId,
  type CodepitTerminalTab,
  type CodepitWorkspace,
} from "./codepitStore";
import { requestTerminalPaste, terminalPasteKey } from "./terminalPaste";

/** Types a command at a workspace terminal's prompt, without running it, and shows the terminal. */
function useSendToTerminal(workspace: CodepitWorkspace, command: string, cwd: string | undefined) {
  const router = useRouter();
  return (existing: CodepitTerminalTab | null) => {
    const current =
      readCodepitState().workspaces.find((candidate) => candidate.id === workspace.id) ?? workspace;
    // A new terminal starts where the agent works, which is not the workspace folder in a worktree.
    const tab =
      existing ??
      addTerminalTab(router, current, {
        activate: false,
        ...(cwd && cwd !== current.cwd ? { cwd } : {}),
      });
    if (tab.kind !== "terminal") return;
    const ownerId = ThreadId.make(workspaceTerminalOwnerId(current.id));
    requestTerminalPaste(
      terminalPasteKey(current.environmentId, ownerId, tab.terminalId),
      command,
      existing === null,
    );
    focusTerminal(scopeThreadRef(current.environmentId, ownerId), tab.terminalId);
    if (current.splitTabId !== tab.id) openCodepitTab(router, current, tab);
  };
}

function TerminalMenu(props: {
  readonly workspace: CodepitWorkspace;
  readonly command: string;
  readonly cwd: string | undefined;
}) {
  const gt = useGT();
  const { workspace } = props;
  const send = useSendToTerminal(workspace, props.command, props.cwd);
  const tabs = workspace.tabs.filter((tab) => tab.kind === "terminal");
  const label = gt`Send to terminal`;

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={label}
            title={label}
          />
        }
      >
        <SquareTerminalIcon className="size-3" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => send(null)}>
          <PlusIcon /> {gt`New terminal`}
        </MenuItem>
        {tabs.length > 0 ? <MenuSeparator /> : null}
        <TerminalTabItems workspace={workspace} tabs={tabs} onSelect={send} />
      </MenuPopup>
    </Menu>
  );
}

/** Mounted with the open menu only, so code blocks do not each watch the terminals. */
function TerminalTabItems(props: {
  readonly workspace: CodepitWorkspace;
  readonly tabs: ReadonlyArray<CodepitTerminalTab>;
  readonly onSelect: (tab: CodepitTerminalTab) => void;
}) {
  const gt = useGT();
  const { environmentId, id } = props.workspace;
  const terminals = useEnvironmentQuery(
    terminalEnvironment.metadata({ environmentId, input: null }),
  ).data;
  const ownerId = workspaceTerminalOwnerId(id);

  return props.tabs.map((tab) => {
    const busy = terminals?.some(
      (terminal) =>
        terminal.threadId === ownerId &&
        terminal.terminalId === tab.terminalId &&
        terminal.hasRunningSubprocess,
    );
    return (
      <MenuItem key={tab.id} onClick={() => props.onSelect(tab)}>
        <SquareTerminalIcon />
        <span className="max-w-48 truncate" dir="auto">
          {tab.title}
        </span>
        {busy ? (
          <span className="ml-auto pl-3 text-xs text-muted-foreground">{gt`Running`}</span>
        ) : null}
      </MenuItem>
    );
  });
}

export function SendToTerminalMenu(props: {
  readonly workspaceId: string;
  readonly command: string;
  readonly cwd: string | undefined;
}) {
  const workspace = useCodepitStore((state) =>
    state.workspaces.find((candidate) => candidate.id === props.workspaceId),
  );
  const canOperate = useEnvironmentScope(
    workspace?.environmentId ?? null,
    AuthTerminalOperateScope,
  );
  if (!workspace || !canOperate) return null;
  return <TerminalMenu workspace={workspace} command={props.command} cwd={props.cwd} />;
}
