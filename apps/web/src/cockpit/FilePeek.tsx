import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { inferReviewCommentFenceLanguage } from "@t3tools/shared/reviewCommentFormat";
import { FileDiffIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import { Suspense, useState, type ReactElement } from "react";

import { SuspenseShikiCodeBlock } from "../components/chat/MarkdownCodeBlock";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../components/ui/preview-card";
import { useTheme } from "../hooks/useTheme";
import { useDiffThemeName } from "../lib/diffRendering";
import { projectEnvironment } from "../state/projects";
import { useEnvironmentQuery } from "../state/query";

const PEEK_LINES = 14;
const LINES_BEFORE_TARGET = 3;
/** Bigger files open in full instead; a hover should never pull a megabyte over the socket. */
export const FILE_PEEK_MAX_BYTES = 256 * 1024;

const UNPEEKABLE_EXTENSION =
  /\.(png|jpe?g|gif|webp|avif|bmp|ico|icns|svgz|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|wasm|woff2?|ttf|otf|eot|mp[34]|m4a|wav|ogg|flac|mov|avi|mkv|webm|sqlite|db|bin|exe|dll|so|dylib|o|a|class|pyc|lockb)$/i;

/** Whether a path names a file whose text is worth a sneak peek. */
export function isPeekableFilePath(path: string): boolean {
  return !UNPEEKABLE_EXTENSION.test(path) && !path.endsWith("/");
}

function splitPath(path: string): { folder: string; name: string } {
  const index = path.replace(/\/+$/, "").lastIndexOf("/");
  return index < 0
    ? { folder: "", name: path }
    : { folder: path.slice(0, index + 1), name: path.slice(index + 1) };
}

function PeekBody(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly line: number | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const themeName = useDiffThemeName(resolvedTheme);
  const query = useEnvironmentQuery(
    projectEnvironment.readFile({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, relativePath: props.path },
    }),
  );
  if (query.error !== null && query.data === null) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        Couldn't read this file here. It may have moved, or the path is relative to another folder.
      </p>
    );
  }
  if (query.data === null) {
    return <p className="px-3 py-2 text-xs text-muted-foreground">Loading…</p>;
  }
  const lines = query.data.contents.split("\n");
  const start =
    props.line === undefined
      ? 0
      : Math.max(0, Math.min(props.line - 1 - LINES_BEFORE_TARGET, lines.length - PEEK_LINES));
  const shown = lines.slice(start, start + PEEK_LINES);
  if (shown.every((text) => text.trim().length === 0)) {
    return <p className="px-3 py-2 text-xs text-muted-foreground">Empty file.</p>;
  }
  const language = inferReviewCommentFenceLanguage(props.path);
  return (
    <div className="flex min-w-0 text-xs">
      <div
        aria-hidden
        className="shrink-0 select-none border-r border-border/60 py-2 pr-2 pl-3 text-right font-mono leading-relaxed text-muted-foreground/60 tabular-nums"
      >
        {shown.map((_, index) => {
          const number = start + index + 1;
          return (
            <div key={number} className={number === props.line ? "font-semibold text-primary" : ""}>
              {number}
            </div>
          );
        })}
      </div>
      <div className="min-w-0 flex-1 overflow-hidden py-2 pr-3 pl-2 [&_pre]:!m-0 [&_pre]:!bg-transparent [&_pre]:!p-0 [&_pre]:text-xs [&_pre]:leading-relaxed [&_pre]:whitespace-pre">
        <Suspense fallback={<pre className="font-mono">{shown.join("\n")}</pre>}>
          <SuspenseShikiCodeBlock
            className={`language-${language}`}
            code={shown.join("\n")}
            themeName={themeName}
            isStreaming={false}
          />
        </Suspense>
      </div>
    </div>
  );
}

/** Codepit: hovering a file link in chat shows its first lines, or the lines around its target line. */
export function FilePeek(props: {
  readonly trigger: ReactElement;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly line: number | undefined;
  /** Finds the file on disk when the link's path is relative to some subfolder. */
  readonly resolvePath: (() => Promise<string>) | undefined;
  readonly byteLength: number | undefined;
  readonly onOpen: (() => void) | undefined;
  readonly resolveOpenInDiff: (() => (() => void) | null) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [resolvedPath, setResolvedPath] = useState<string | null>(null);
  const path = resolvedPath ?? props.path;
  const { folder, name } = splitPath(path);
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next || resolvedPath !== null) return;
    if (!props.resolvePath) {
      setResolvedPath(props.path);
      return;
    }
    void props.resolvePath().then(
      (found) => setResolvedPath(found),
      () => setResolvedPath(props.path),
    );
  };
  const tooLarge = props.byteLength !== undefined && props.byteLength > FILE_PEEK_MAX_BYTES;
  const openDiff = open ? (props.resolveOpenInDiff?.() ?? null) : null;
  return (
    <PreviewCard open={open} onOpenChange={handleOpenChange}>
      <PreviewCardTrigger render={props.trigger} delay={400} closeDelay={150} />
      {open ? (
        <PreviewCardPopup
          align="start"
          className="w-[34rem] max-w-[calc(100vw-2rem)] overflow-hidden"
        >
          <div className="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-xs" dir="ltr" title={path}>
              <span className="text-muted-foreground">{folder}</span>
              <span className="font-medium text-foreground">{name}</span>
              {props.line !== undefined ? (
                <span className="text-muted-foreground">:{props.line}</span>
              ) : null}
            </span>
            {openDiff ? (
              <button
                type="button"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-primary hover:bg-accent"
                onClick={() => {
                  setOpen(false);
                  openDiff();
                }}
              >
                <FileDiffIcon className="size-3" />
                Changes
              </button>
            ) : null}
            {props.onOpen ? (
              <button
                type="button"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => {
                  setOpen(false);
                  props.onOpen?.();
                }}
              >
                <SquareArrowOutUpRightIcon className="size-3" />
                Open
              </button>
            ) : null}
          </div>
          {tooLarge ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              Too large to preview here; open it to read it.
            </p>
          ) : resolvedPath === null ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">Loading…</p>
          ) : (
            <PeekBody
              environmentId={props.environmentId}
              cwd={props.cwd}
              path={resolvedPath}
              line={props.line}
            />
          )}
        </PreviewCardPopup>
      ) : null}
    </PreviewCard>
  );
}
