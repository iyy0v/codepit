import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { FileDiff } from "@pierre/diffs/react";
import { useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { DiffWorkerPoolProvider } from "../../components/DiffWorkerPoolProvider";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { useRenderedAppearance } from "../../hooks/useTheme";
import diffThemeCss from "../../lib/diffTheme.css?inline";
import { getRenderablePatch, resolveFileDiffPath, useDiffThemeName } from "../../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import { useEnvironmentQuery } from "../../state/query";
import { reviewEnvironment } from "../../state/review";

/** Files past this many start folded, so a large commit opens fast. */
const OPEN_FILES = 5;

function CommitFiles(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly sha: string;
}) {
  const { environmentId, cwd, sha } = props;
  const messages = useMessages();
  const appearance = useRenderedAppearance();
  const themeName = useDiffThemeName(appearance);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const preview = useEnvironmentQuery(
    reviewEnvironment.diffPreview({ environmentId, input: { cwd, commitSha: sha } }),
  );
  const source = preview.data?.sources.find((candidate) => candidate.kind === "commit");
  if (source === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        {preview.error ?? (preview.isSuccess ? "No changes to show." : "Reading the changes…")}
      </p>
    );
  }
  const patch = getRenderablePatch(source.diff, `codepit-commit:${sha}`, undefined, messages);
  if (patch === null) return <p className="text-sm text-muted-foreground">No files changed.</p>;
  if (patch.kind === "raw") {
    return <pre className="overflow-x-auto rounded-md bg-muted/40 p-2 text-xs">{patch.text}</pre>;
  }
  const stats = new Map((source.files ?? []).map((file) => [file.path, file]));
  return (
    <DiffWorkerPoolProvider>
      <ul className="flex flex-col gap-1">
        {patch.files.map((file, index) => {
          const path = resolveFileDiffPath(file);
          const stat = stats.get(path);
          const open = index < OPEN_FILES !== toggled.has(path);
          const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
          return (
            <li key={path} className="flex flex-col">
              <button
                type="button"
                aria-expanded={open}
                className="flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 text-left text-xs hover:bg-accent"
                onClick={() => {
                  const next = new Set(toggled);
                  if (!next.delete(path)) next.add(path);
                  setToggled(next);
                }}
              >
                <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
                <span dir="ltr" className="min-w-0 flex-1 truncate font-mono" title={path}>
                  {path}
                </span>
                {stat === undefined ? null : (
                  <span className="flex shrink-0 gap-1.5 font-mono tabular-nums">
                    <span className="text-diff-addition-foreground">+{stat.additions}</span>
                    <span className="text-diff-deletion-foreground">-{stat.deletions}</span>
                  </span>
                )}
              </button>
              {open ? (
                <FileDiff
                  fileDiff={file}
                  options={{
                    collapsed: false,
                    disableFileHeader: true,
                    diffStyle: "unified",
                    theme: themeName,
                    themeType: appearance,
                    preferredHighlighter: PREFERRED_HIGHLIGHTER,
                    unsafeCSS: diffThemeCss,
                  }}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {source.truncated ? (
        <p className="pt-2 text-xs text-muted-foreground">
          These changes are too large to show in full.
        </p>
      ) : null}
    </DiffWorkerPoolProvider>
  );
}

export interface GitChangesTarget {
  readonly title: string;
  readonly description: string;
  readonly body: string;
  readonly shas: ReadonlyArray<string>;
}

/** What one commit, or one stash, changed. */
export function GitChangesDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly target: GitChangesTarget;
  readonly onClose: () => void;
}) {
  const { target } = props;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{target.title}</DialogTitle>
          <DialogDescription>{target.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {target.body === "" ? null : (
              <p dir="auto" className="text-sm wrap-break-word whitespace-pre-wrap">
                {target.body}
              </p>
            )}
            {target.shas.map((sha) => (
              <CommitFiles
                key={sha}
                environmentId={props.environmentId}
                cwd={props.cwd}
                sha={sha}
              />
            ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
