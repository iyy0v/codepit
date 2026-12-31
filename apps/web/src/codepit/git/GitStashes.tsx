import type { GitPanelStash } from "@codepit/contracts/codepitGit";
import { formatRelativeTimeLabel } from "@codepit/client-runtime/relative-time";
import { useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { readLocalApi } from "../../localApi";
import { GitChangesDialog } from "./GitChangesDialog";
import type { GitFolder } from "./useGitFolder";

const stashName = (stash: GitPanelStash) => stash.message || "Unnamed stash";

export function GitStashes(props: {
  readonly folder: GitFolder;
  readonly stashes: ReadonlyArray<GitPanelStash>;
}) {
  const { folder, stashes } = props;
  const messages = useMessages();
  const [opened, setOpened] = useState<GitPanelStash | null>(null);
  const busy = !folder.canWrite || folder.running !== null;
  const origin = (stash: GitPanelStash) =>
    [stash.branch, formatRelativeTimeLabel(stash.at, messages)].filter(Boolean).join(" · ");
  const drop = async (stash: GitPanelStash) => {
    const confirmed = await readLocalApi()?.dialogs.confirm(
      `Drop "${stashName(stash)}"?\nIts changes are deleted.`,
      { variant: "destructive" },
    );
    if (confirmed) await folder.act({ kind: "stash_drop", sha: stash.sha });
  };
  return (
    <ul className="flex flex-col">
      {stashes.map((stash) => (
        <li
          key={stash.sha}
          className="flex min-w-0 items-center gap-1 rounded-md pe-1 hover:bg-sidebar-row-hover/50"
        >
          <button
            type="button"
            className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left"
            onClick={() => setOpened(stash)}
          >
            <span
              dir="auto"
              className="w-full truncate text-xs text-foreground"
              title={stashName(stash)}
            >
              {stashName(stash)}
            </span>
            <span className="w-full truncate text-2xs text-muted-foreground">{origin(stash)}</span>
          </button>
          <Button
            size="micro"
            variant="outline"
            disabled={busy}
            title="Apply these changes and remove the stash"
            onClick={() => void folder.act({ kind: "stash_apply", sha: stash.sha, drop: true })}
          >
            Pop
          </Button>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={`Actions for ${stashName(stash)}`}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => setOpened(stash)}>View changes</MenuItem>
              <MenuItem
                disabled={busy}
                onClick={() =>
                  void folder.act({ kind: "stash_apply", sha: stash.sha, drop: false })
                }
              >
                Apply, keep the stash
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" disabled={busy} onClick={() => void drop(stash)}>
                Drop…
              </MenuItem>
            </MenuPopup>
          </Menu>
        </li>
      ))}
      {opened === null ? null : (
        <GitChangesDialog
          environmentId={folder.environmentId}
          cwd={folder.cwd}
          target={{
            title: stashName(opened),
            description: origin(opened),
            body: "",
            shas: [opened.sha, ...(opened.untrackedSha === null ? [] : [opened.untrackedSha])],
          }}
          onClose={() => setOpened(null)}
        />
      )}
    </ul>
  );
}
