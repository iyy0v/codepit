import {
  hasTrailingPathSeparator,
  resolveProjectPathForDispatch,
} from "@codepit/client-runtime/state/projects";
import { isAbsolutePath } from "@codepit/shared/path";

const REFUSED = /[/\\:*?"<>|\u0000-\u001f]+/g;

/**
 * What the folder name field keeps while it is typed: spaces become `-` and refused characters
 * go, but the ends stay, so a `-` typed before the next word is not lost.
 */
export function typedFolderName(typed: string): string {
  return typed.replace(REFUSED, "").replace(/\s/g, "-");
}

/**
 * The folder a new project gets from its name: trimmed, whitespace runs become `-`, and path
 * separators and characters most file systems refuse are dropped. Empty when nothing is left.
 */
export function projectFolderName(name: string): string {
  return name
    .trim()
    .replace(REFUSED, "")
    .replace(/\s+/g, "-")
    .replace(/^[.-]+|-+$/g, "");
}

/** `location` joined with `folder`, keeping a home-relative `~/` as it is. */
export function projectFolderPath(location: string, folder: string): string {
  const base = location.trim().replace(/[/\\]+$/, "");
  return base === "" || base === "~" ? `~/${folder}` : `${base}/${folder}`;
}

/** Whether every word of `query` is in the project's title or folder path. */
export function matchesProjectSearch(
  project: { readonly title: string; readonly workspaceRoot: string },
  query: string,
): boolean {
  const text = `${project.title}\n${project.workspaceRoot}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/**
 * The folder a typed path opens, or null while it names none. The listing decides, so a half-typed
 * name opens nothing; a connection that can't list folders has to be trusted with a full path.
 */
export function chosenFolderPath(input: {
  readonly query: string;
  readonly canBrowse: boolean;
  readonly listedPath: string | null;
  readonly exactEntryPath: string | null;
  readonly platform: string;
}): string | null {
  const query = input.query.trim();
  const path = input.canBrowse
    ? (input.exactEntryPath ?? (hasTrailingPathSeparator(query) ? input.listedPath : null))
    : isAbsolutePath(query)
      ? query
      : null;
  return path === null ? null : resolveProjectPathForDispatch(path, null, input.platform);
}
