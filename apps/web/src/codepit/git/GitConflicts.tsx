import type { GitPanelAction, GitPanelState } from "@codepit/contracts/codepitGit";
import { TriangleAlertIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { MiddleTruncate } from "../../components/ui/middle-truncate";
import { readLocalApi } from "../../localApi";
import type { GitFolder } from "./useGitFolder";

const TITLE = {
  merge: "Merge in progress",
  rebase: "Rebase in progress",
  "cherry-pick": "Cherry-pick in progress",
  revert: "Revert in progress",
} as const;

/** What a stopped merge or rebase still needs, and the way out of it. */
export function GitConflicts(props: { readonly folder: GitFolder; readonly state: GitPanelState }) {
  const { folder, state } = props;
  const { operation, conflicts } = state;
  if (operation === null && conflicts.length === 0) return null;
  const busy = !folder.canWrite || folder.running !== null;
  const resolve = (
    paths: ReadonlyArray<string>,
    take: Extract<GitPanelAction, { kind: "resolve" }>["take"],
  ) => void folder.act({ kind: "resolve", paths, take });
  const abort = async () => {
    if (operation === null) return;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      `Abort the ${operation}?\nConflicts you resolved in it are lost.`,
      { variant: "destructive" },
    );
    if (confirmed) await folder.act({ kind: "abort", operation });
  };
  // A rebase replays your commits on the other branch, which swaps what Git calls ours and theirs.
  const [oursLabel, theirsLabel] =
    operation === "rebase"
      ? ["Use the new base's version", "Use your commit's version"]
      : ["Use this branch's version", "Use the incoming version"];
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-warning/32 bg-warning/4 p-2">
      <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
        <TriangleAlertIcon className="size-3.5 shrink-0 text-warning" />
        <span className="min-w-0 truncate">
          {operation === null ? "Conflicts to resolve" : TITLE[operation]}
        </span>
      </div>
      {conflicts.length === 0 ? (
        <p className="text-xs text-muted-foreground">No conflicts left. Continue to finish.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Edit each file and mark it resolved, or take one side.
            {operation === null ? " Then commit." : null}
          </p>
          <ul className="flex max-h-48 flex-col overflow-y-auto">
            {conflicts.map((path) => (
              <li key={path} className="flex min-w-0 items-center gap-1.5 text-xs">
                <span className="flex min-w-0 flex-1 font-mono">
                  <MiddleTruncate value={path} className="flex-1" />
                </span>
                <Menu>
                  <MenuTrigger
                    disabled={busy}
                    render={
                      <Button size="micro" variant="ghost-muted" aria-label={`Resolve ${path}`} />
                    }
                  >
                    Resolve
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem onClick={() => resolve([path], "edited")}>Mark as resolved</MenuItem>
                    <MenuSeparator />
                    <MenuItem onClick={() => resolve([path], "ours")}>{oursLabel}</MenuItem>
                    <MenuItem onClick={() => resolve([path], "theirs")}>{theirsLabel}</MenuItem>
                  </MenuPopup>
                </Menu>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex flex-wrap gap-1.5">
        {conflicts.length > 1 ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => resolve(conflicts, "edited")}
          >
            Mark all resolved
          </Button>
        ) : null}
        {operation === null ? null : (
          <>
            <Button
              size="xs"
              disabled={busy || conflicts.length > 0}
              onClick={() => void folder.act({ kind: "continue", operation })}
            >
              Continue
            </Button>
            {operation === "merge" ? null : (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                title="Leave this commit out and go on"
                onClick={() => void folder.act({ kind: "skip", operation })}
              >
                Skip commit
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => void abort()}
            >
              Abort
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
