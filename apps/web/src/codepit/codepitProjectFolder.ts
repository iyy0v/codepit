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
