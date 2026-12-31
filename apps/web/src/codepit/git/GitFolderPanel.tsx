import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { VcsRef } from "@codepit/contracts/git";
import {
  ArchiveIcon,
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  ChevronDownIcon,
  EllipsisIcon,
  GitBranchIcon,
  GitCommitIcon,
} from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";

import { GitActionsControl, type GitActionsHandle } from "../../components/GitActionsControl";
import { Button } from "../../components/ui/button";
import { CollapsibleSectionHeader } from "../../components/ui/collapsible-section-header";
import { ComboboxTrigger } from "../../components/ui/combobox";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { MiddleTruncate } from "../../components/ui/middle-truncate";
import { RefreshIcon } from "../../components/ui/refresh-icon";
import { readLocalApi } from "../../localApi";
import { GitActionDialog, type GitDialog } from "./GitActionDialog";
import { GitConflicts } from "./GitConflicts";
import { GitHistory } from "./GitHistory";
import { GitRefPicker } from "./GitRefPicker";
import { GitStashes } from "./GitStashes";
import { useGitFolder, type GitFolder } from "./useGitFolder";

function BranchRow(props: {
  readonly folder: GitFolder;
  readonly onDialog: (dialog: GitDialog) => void;
}) {
  const { folder, onDialog } = props;
  const { status, state } = folder;
  const branch = status?.refName ?? null;
  const ahead = status?.aheadCount ?? 0;
  const behind = status?.behindCount ?? 0;
  const busy = !folder.canWrite || folder.running !== null;
  const label =
    branch ??
    (state?.rebasing != null
      ? `Rebasing ${state.rebasing}`
      : status?.headSha
        ? `Detached at ${status.headSha.slice(0, 7)}`
        : "No branch");

  const switchTo = async (ref: VcsRef) => {
    if (ref.current) return;
    const action = {
      kind: "switch_branch",
      name: ref.name,
      remote: ref.isRemote === true,
      stash: false,
    } as const;
    const result = await folder.act(action);
    if (result?.status !== "blocked") return;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      `Your uncommitted changes are in the way of ${ref.name}. Stash them and switch?`,
      { initialFocus: "confirm" },
    );
    if (confirmed) await folder.act({ ...action, stash: true });
  };
  const forcePush = async (name: string) => {
    const confirmed = await readLocalApi()?.dialogs.confirm(
      `Force push ${name}?\nThis replaces its commits on the remote with yours. It stops if the remote has commits you have not seen.`,
      { variant: "destructive" },
    );
    if (confirmed) await folder.act({ kind: "force_push", branch: name });
  };

  return (
    <div className="flex min-w-0 items-center gap-1">
      <GitRefPicker
        environmentId={folder.environmentId}
        cwd={folder.cwd}
        value={branch}
        isDisabled={(ref) => !ref.current && ref.worktreePath !== null}
        notice="Switches the branch of this folder, for every chat and terminal working in it. A branch marked worktree is already open in another folder."
        onPick={(ref) => void switchTo(ref)}
        onCreate={(name) =>
          void folder.act({ kind: "create_branch", name, from: null, switchTo: true })
        }
      >
        <ComboboxTrigger
          aria-label={`Switch branch, now ${label}`}
          disabled={busy}
          render={<Button variant="outline" size="sm" />}
          className="min-w-0 flex-1 justify-between"
        >
          <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <MiddleTruncate value={label} className="flex-1 text-left" />
          {ahead > 0 || behind > 0 ? (
            <span
              className="flex shrink-0 gap-1 text-xs text-muted-foreground tabular-nums"
              title={`${ahead} to push, ${behind} to pull`}
            >
              {ahead > 0 ? <span>↑{ahead}</span> : null}
              {behind > 0 ? <span>↓{behind}</span> : null}
            </span>
          ) : null}
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </ComboboxTrigger>
      </GitRefPicker>
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label="Fetch from every remote"
        title="Fetch from every remote"
        disabled={busy}
        onClick={() => void folder.act({ kind: "fetch" })}
      >
        <RefreshIcon />
      </Button>
      <Menu>
        <MenuTrigger
          disabled={busy}
          render={<Button size="icon-sm" variant="ghost-muted" aria-label="More Git actions" />}
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {branch === null ? null : (
            <>
              <MenuItem onClick={() => onDialog({ kind: "merge", into: branch })}>
                Merge into this branch…
              </MenuItem>
              <MenuItem onClick={() => onDialog({ kind: "rebase", branch })}>Rebase onto…</MenuItem>
              <MenuSeparator />
              <MenuItem
                disabled={!status?.hasUpstream}
                onClick={() => void folder.act({ kind: "pull", mode: "merge" })}
              >
                Pull with merge
              </MenuItem>
              <MenuItem
                disabled={!status?.hasUpstream}
                onClick={() => void folder.act({ kind: "pull", mode: "rebase" })}
              >
                Pull with rebase
              </MenuItem>
              <MenuItem disabled={!status?.hasUpstream} onClick={() => void forcePush(branch)}>
                Force push…
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => onDialog({ kind: "rename", name: branch })}>
                Rename this branch…
              </MenuItem>
            </>
          )}
          <MenuItem onClick={() => onDialog({ kind: "delete" })}>Delete a branch…</MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

function ActionRow(props: {
  readonly folder: GitFolder;
  readonly onCommit: () => void;
  readonly onPush: () => void;
  readonly onStash: () => void;
}) {
  const { folder } = props;
  const { status } = folder;
  const busy = !folder.canWrite || folder.running !== null || status === null;
  const ahead = status?.aheadCount ?? 0;
  const behind = status?.behindCount ?? 0;
  const dirty = status?.hasWorkingTreeChanges === true;
  const conflicted = (folder.state?.conflicts.length ?? 0) > 0;
  const operation = folder.state?.operation ?? null;
  const onBranch = status?.refName != null;
  const canPull = onBranch && status?.hasUpstream === true;
  const canPush = onBranch && status?.hasPrimaryRemote === true && ahead > 0 && behind === 0;
  const diverged = canPull && ahead > 0 && behind > 0;
  const pullIcon = <ArrowDownToLineIcon />;
  return (
    <div className="grid grid-cols-4 gap-1.5">
      <Button
        size="xs"
        variant="outline"
        disabled={busy || !dirty || conflicted}
        title={conflicted ? "Resolve the conflicts first" : undefined}
        onClick={props.onCommit}
      >
        <GitCommitIcon />
        Commit
      </Button>
      {diverged ? (
        <Menu>
          <MenuTrigger disabled={busy} render={<Button size="xs" variant="outline" />}>
            {pullIcon}
            Pull
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuItem onClick={() => void folder.act({ kind: "pull", mode: "merge" })}>
              Merge the remote's commits
            </MenuItem>
            <MenuItem onClick={() => void folder.act({ kind: "pull", mode: "rebase" })}>
              Rebase yours on top
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : (
        <Button
          size="xs"
          variant="outline"
          disabled={busy || !canPull}
          title={canPull ? undefined : "This branch does not follow a remote branch"}
          onClick={() => void folder.act({ kind: "pull", mode: "ff" })}
        >
          {pullIcon}
          Pull
        </Button>
      )}
      <Button
        size="xs"
        variant="outline"
        disabled={busy || !canPush}
        title={
          diverged
            ? "The remote has other commits. Pull them, or force push from the menu above."
            : behind > 0
              ? "The remote has newer commits. Pull first."
              : undefined
        }
        onClick={props.onPush}
      >
        <ArrowUpFromLineIcon />
        Push
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={busy || !dirty || conflicted || operation !== null}
        title={operation === null ? undefined : `Finish or abort the ${operation} first`}
        onClick={props.onStash}
      >
        <ArchiveIcon />
        Stash
      </Button>
    </div>
  );
}

/** One folder's branch, changes, stashes and history. */
export function GitFolderPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly heading: string | null;
  readonly historyOpen: boolean;
  readonly control: Omit<
    ComponentProps<typeof GitActionsControl>,
    "environmentId" | "handleRef" | "showActions" | "showChanges"
  >;
}) {
  const { environmentId, cwd, heading } = props;
  const folder = useGitFolder(environmentId, cwd);
  const actions = useRef<GitActionsHandle>(null);
  const [dialog, setDialog] = useState<GitDialog | null>(null);
  const [historyOpen, setHistoryOpen] = useState(props.historyOpen);
  const [stashesOpen, setStashesOpen] = useState(true);
  const isRepo = folder.status?.isRepo === true;
  const stashes = folder.state?.stashes ?? [];
  return (
    <section className="flex flex-col gap-2">
      {heading === null ? null : (
        <h3 className="truncate text-xs font-medium text-muted-foreground" title={cwd}>
          {heading}
        </h3>
      )}
      {isRepo ? <BranchRow folder={folder} onDialog={setDialog} /> : null}
      {isRepo && folder.state !== null ? (
        <GitConflicts folder={folder} state={folder.state} />
      ) : null}
      {isRepo ? (
        <ActionRow
          folder={folder}
          onCommit={() => actions.current?.start("commit")}
          onPush={() => actions.current?.start("push")}
          onStash={() => setDialog({ kind: "stash" })}
        />
      ) : null}
      <GitActionsControl
        {...props.control}
        environmentId={environmentId}
        handleRef={actions}
        showActions
        showChanges
      />
      {stashes.length > 0 ? (
        <div className="flex flex-col">
          <CollapsibleSectionHeader
            expanded={stashesOpen}
            accessory={<span className="tabular-nums">{stashes.length}</span>}
            onClick={() => setStashesOpen(!stashesOpen)}
          >
            Stashes
          </CollapsibleSectionHeader>
          {stashesOpen ? <GitStashes folder={folder} stashes={stashes} /> : null}
        </div>
      ) : null}
      {isRepo ? (
        <div className="flex flex-col">
          <CollapsibleSectionHeader
            expanded={historyOpen}
            onClick={() => setHistoryOpen(!historyOpen)}
          >
            History
          </CollapsibleSectionHeader>
          {historyOpen ? (
            <GitHistory folder={folder} onBranch={(from) => setDialog({ kind: "create", from })} />
          ) : null}
        </div>
      ) : null}
      {dialog === null ? null : (
        <GitActionDialog
          key={JSON.stringify(dialog)}
          folder={folder}
          dialog={dialog}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}
