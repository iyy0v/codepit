import type { GitPanelCommit, GitPanelLog } from "@codepit/contracts/codepitGit";
import { formatRelativeTimeLabel } from "@codepit/client-runtime/relative-time";
import { revisionedQuery } from "@codepit/client-runtime/state/revisionedQuery";
import { useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useNowMinute } from "../../hooks/useNowMinute";
import { readLocalApi } from "../../localApi";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { codepitGitLog } from "../codepitRpc";
import { GitChangesDialog } from "./GitChangesDialog";
import type { GitFolder } from "./useGitFolder";

const PAGE = 30;
const MAX_COMMITS = 1000;
const RECENT_MS = 30 * 24 * 60 * 60 * 1000;

const REF_VARIANT = {
  head: "info",
  branch: "outline",
  remote: "secondary",
  tag: "warning",
} as const;

function CommitRow(props: {
  readonly folder: GitFolder;
  readonly commit: GitPanelCommit;
  readonly when: string;
  readonly onOpen: () => void;
  readonly onBranch: (from: string) => void;
}) {
  const { folder, commit } = props;
  const { status } = folder;
  const busy = !folder.canWrite || folder.running !== null;
  const canUndo = commit.sha === status?.headSha && commit.parents.length === 1;
  const undo = async () => {
    const pushed = status?.hasUpstream === true && status.aheadCount === 0;
    if (pushed) {
      const confirmed = await readLocalApi()?.dialogs.confirm(
        "This commit is already on the remote. Undo it here anyway?\nPushing afterwards needs a force push.",
      );
      if (!confirmed) return;
    }
    await folder.act({ kind: "undo_commit", sha: commit.sha });
  };
  return (
    <li className="group/commit flex min-w-0 items-center gap-1 rounded-md pe-1 hover:bg-sidebar-row-hover/50">
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left"
        onClick={props.onOpen}
      >
        <span dir="auto" className="w-full truncate text-xs text-foreground" title={commit.subject}>
          {commit.subject || "(no message)"}
        </span>
        {commit.refs.length === 0 ? null : (
          <span className="flex w-full min-w-0 flex-wrap gap-1">
            {commit.refs.map((ref) => (
              <Badge key={`${ref.kind}:${ref.name}`} size="sm" variant={REF_VARIANT[ref.kind]}>
                <bdi dir="ltr" className="max-w-48 truncate" title={ref.name}>
                  {ref.name}
                </bdi>
              </Badge>
            ))}
          </span>
        )}
        <span
          className="flex w-full min-w-0 gap-1.5 text-2xs text-muted-foreground"
          title={new Date(commit.at).toLocaleString()}
        >
          <span dir="ltr" className="shrink-0 font-mono">
            {commit.sha.slice(0, 7)}
          </span>
          <span dir="auto" className="min-w-0 truncate">
            {commit.author}
          </span>
          <span className="shrink-0">{props.when}</span>
        </span>
      </button>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={`Actions for ${commit.sha.slice(0, 7)}`}
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={props.onOpen}>View changes</MenuItem>
          <MenuItem onClick={() => void writeTextToClipboard(commit.sha)}>Copy hash</MenuItem>
          <MenuSeparator />
          <MenuItem disabled={busy} onClick={() => props.onBranch(commit.sha)}>
            Create branch here…
          </MenuItem>
          <MenuItem
            disabled={busy}
            onClick={() => void folder.act({ kind: "cherry_pick", sha: commit.sha })}
          >
            Cherry-pick
          </MenuItem>
          <MenuItem
            disabled={busy}
            onClick={() => void folder.act({ kind: "revert", sha: commit.sha })}
          >
            Revert
          </MenuItem>
          {canUndo ? (
            <MenuItem disabled={busy} onClick={() => void undo()}>
              Undo commit, keep changes
            </MenuItem>
          ) : null}
        </MenuPopup>
      </Menu>
    </li>
  );
}

export function GitHistory(props: {
  readonly folder: GitFolder;
  readonly onBranch: (from: string) => void;
}) {
  const { folder } = props;
  const messages = useMessages();
  const [scope, setScope] = useState<"head" | "all">("head");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [opened, setOpened] = useState<GitPanelCommit | null>(null);
  const query = useDebouncedValue(text.trim(), 250);
  const log = useEnvironmentQuery(
    revisionedQuery(
      codepitGitLog({
        environmentId: folder.environmentId,
        input: { cwd: folder.cwd, scope, query, limit },
      }),
      null,
      { detail: folder.historyRevision },
    ),
  );
  // A longer page or another search is a new query; the last answer stays until it arrives.
  const [shown, setShown] = useState<GitPanelLog | null>(log.data);
  if (log.data !== null && log.data !== shown) setShown(log.data);
  const now = Date.parse(useNowMinute());
  const when = (at: string) =>
    now - Date.parse(at) < RECENT_MS
      ? formatRelativeTimeLabel(at, messages, now)
      : new Date(at).toLocaleDateString();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Input
            size="compact"
            type="search"
            aria-label="Search the history"
            placeholder="Message or hash"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setLimit(PAGE);
            }}
          />
        </div>
        <ToggleGroup
          aria-label="Branches"
          value={[scope]}
          onValueChange={([next]) => {
            if (next !== "head" && next !== "all") return;
            setScope(next);
            setLimit(PAGE);
          }}
        >
          <Toggle value="head">Current</Toggle>
          <Toggle value="all">All</Toggle>
        </ToggleGroup>
      </div>
      {log.error !== null ? (
        <p className="px-2 text-xs text-destructive-foreground">{log.error}</p>
      ) : shown === null ? (
        <p className="px-2 text-xs text-muted-foreground">Reading the history…</p>
      ) : shown.commits.length === 0 ? (
        <p className="px-2 text-xs text-muted-foreground">
          {query === "" ? "No commits yet." : "No commit matches."}
        </p>
      ) : (
        <ul className="flex flex-col">
          {shown.commits.map((commit) => (
            <CommitRow
              key={commit.sha}
              folder={folder}
              commit={commit}
              when={when(commit.at)}
              onOpen={() => setOpened(commit)}
              onBranch={props.onBranch}
            />
          ))}
        </ul>
      )}
      {shown?.hasMore && limit < MAX_COMMITS ? (
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={log.isPending}
          onClick={() => setLimit(Math.min(MAX_COMMITS, limit * 2))}
        >
          Show more
        </Button>
      ) : null}
      {opened === null ? null : (
        <GitChangesDialog
          environmentId={folder.environmentId}
          cwd={folder.cwd}
          target={{
            title: opened.subject || "(no message)",
            description: `${opened.sha.slice(0, 10)} · ${opened.author} · ${new Date(opened.at).toLocaleString()}`,
            body: opened.body,
            shas: [opened.sha],
          }}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}
