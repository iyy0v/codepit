import { useRouter } from "@tanstack/react-router";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GitBranchIcon,
} from "lucide-react";
import { useState } from "react";

import { GitActionsControl } from "../../components/GitActionsControl";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import { openCodepitWorkspace } from "../codepitNavigation";
import { readCodepitState, useCodepitStore, type CodepitWorkspace } from "../codepitStore";

const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

/** A home folder (or the root) is rarely a repository; it would only add noise here. */
const isHomeOrRoot = (path: string) =>
  /^\/(?:(?:home|Users)\/[^/]+|root)?\/?$/.test(path) || /^[A-Za-z]:\\Users\\[^\\]+\\?$/.test(path);

function RepoRow(props: {
  readonly workspace: CodepitWorkspace;
  readonly names: ReadonlyArray<string>;
  readonly current: boolean;
}) {
  const { workspace } = props;
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const status = useEnvironmentQuery(
    vcsEnvironment.status({
      environmentId: workspace.environmentId,
      input: { cwd: workspace.cwd, omitWorkingTreeFiles: false },
    }),
  );
  const data = status.data;
  if (data !== null && !data.isRepo) return null;
  const files = data?.workingTree.files ?? [];
  const insertions = files.reduce((sum, file) => sum + file.insertions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const ahead = data?.aheadCount ?? 0;
  const behind = data?.behindCount ?? 0;
  const clean = data !== null && files.length === 0 && ahead === 0 && behind === 0;

  return (
    <li
      className={cn(
        "flex list-none flex-col rounded-md border border-transparent",
        props.current && "border-border",
        expanded && "bg-sidebar-row-hover/40",
      )}
    >
      <div className="flex min-w-0 items-start gap-1.5 px-1.5 py-1.5">
        <button
          type="button"
          aria-label={expanded ? "Hide commit and push" : "Show commit and push"}
          aria-expanded={expanded}
          className="mt-0.5 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer flex-col items-start text-left"
          title={`Open ${props.names.join(", ")}`}
          onClick={() => {
            openCodepitWorkspace(router, workspace);
            readCodepitState().setActiveTool("git");
          }}
        >
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className="truncate text-sm text-sidebar-foreground">
              {baseName(workspace.cwd)}
            </span>
            {clean ? <span className="size-1.5 shrink-0 rounded-full bg-success" /> : null}
          </span>
          <span className="flex w-full min-w-0 items-center gap-2 text-2xs text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1">
              <GitBranchIcon className="size-3 shrink-0" />
              <span className="truncate">{data?.refName ?? (data ? "detached" : "…")}</span>
            </span>
            {files.length > 0 ? (
              <span className="shrink-0">
                {files.length} changed <span className="text-success">+{insertions}</span>{" "}
                <span className="text-destructive">−{deletions}</span>
              </span>
            ) : null}
            {ahead > 0 ? (
              <span className="inline-flex shrink-0 items-center text-primary" title="To push">
                <ArrowUpIcon className="size-3" />
                {ahead}
              </span>
            ) : null}
            {behind > 0 ? (
              <span className="inline-flex shrink-0 items-center text-warning" title="To pull">
                <ArrowDownIcon className="size-3" />
                {behind}
              </span>
            ) : null}
            {data && !data.hasPrimaryRemote ? <span className="shrink-0">no remote</span> : null}
          </span>
          {data?.pr ? (
            <span className="w-full truncate text-2xs text-muted-foreground">
              PR #{data.pr.number} · {data.pr.state} · {data.pr.title}
            </span>
          ) : null}
          {props.names.length > 1 || props.names[0] !== baseName(workspace.cwd) ? (
            <span className="w-full truncate text-2xs text-muted-foreground/80" dir="auto">
              {props.names.join(" · ")}
            </span>
          ) : null}
        </button>
      </div>
      {expanded ? (
        <div className="px-2 pb-2">
          <GitActionsControl
            target={{
              key: `repos:${workspace.id}`,
              cwd: workspace.cwd,
              name: baseName(workspace.cwd),
            }}
            threadRef={null}
            {...(workspace.projectId ? { owner: { projectId: workspace.projectId } } : {})}
            showActions
          />
        </div>
      ) : null}
    </li>
  );
}

/** Codepit: every workspace's repository in one list: branch, changes, and what to push or pull. */
export function ReposTool({ workspace }: { readonly workspace: CodepitWorkspace | null }) {
  const workspaces = useCodepitStore((state) => state.workspaces);
  const repos = new Map<string, { workspace: CodepitWorkspace; names: string[] }>();
  for (const candidate of workspaces) {
    if (candidate.archivedAt || isHomeOrRoot(candidate.cwd)) continue;
    const key = `${candidate.environmentId}:${candidate.cwd}`;
    const entry = repos.get(key);
    if (entry) entry.names.push(candidate.name);
    else repos.set(key, { workspace: candidate, names: [candidate.name] });
  }
  if (repos.size === 0) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        No workspace has a project folder yet.
      </p>
    );
  }
  return (
    <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 py-2">
      {[...repos.values()].map((entry) => (
        <RepoRow
          key={`${entry.workspace.environmentId}:${entry.workspace.cwd}`}
          workspace={entry.workspace}
          names={entry.names}
          current={workspace !== null && workspace.cwd === entry.workspace.cwd}
        />
      ))}
    </ul>
  );
}
