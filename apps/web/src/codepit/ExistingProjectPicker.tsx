import {
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath,
} from "@codepit/client-runtime/state/filesystem";
import { appendBrowsePathSegment, findProjectByPath } from "@codepit/client-runtime/state/projects";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { CheckIcon, CornerLeftUpIcon, FolderIcon, FolderOpenIcon } from "lucide-react";
import type { ReactNode } from "react";

import { getEnvironmentBrowsePlatform } from "../components/CommandPalette.logic";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { cn } from "../lib/utils";
import type { useProjects } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { filesystemEnvironment, useFilesystemReadAccess } from "../state/filesystem";
import { useEnvironmentQuery } from "../state/query";
import { textDirection } from "../textDirection";
import { chosenFolderPath, matchesProjectSearch } from "./codepitProjectFolder";

type Project = ReturnType<typeof useProjects>[number];

/** What the picker opens: a project Codepit knows, or a folder that becomes one. */
type ExistingProjectChoice =
  | { readonly kind: "project"; readonly project: Project }
  | { readonly kind: "folder"; readonly path: string };

const FOLDER_LIMIT = 200;

const projectKeyOf = (project: Project) => `${project.environmentId}:${project.id}`;

/** One field for both: words search the known projects, a path browses the machine's folders. */
export function useExistingProjectPicker(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<Project>;
  readonly query: string;
  readonly projectKey: string | null;
  readonly enabled: boolean;
}) {
  const { environments } = useEnvironments();
  const platform = getEnvironmentBrowsePlatform(
    environments.find((each) => each.environmentId === input.environmentId)?.serverConfig
      ?.environment.platform.os,
  );
  const access = useFilesystemReadAccess(input.environmentId);
  const browsePath = getFilesystemBrowsePath(input.query.trimStart(), platform);
  const listing = useEnvironmentQuery(
    input.enabled &&
      input.environmentId !== null &&
      access.canReadFiles &&
      browsePath.directoryPath.length > 0
      ? filesystemEnvironment.browse({
          environmentId: input.environmentId,
          input: { partialPath: browsePath.directoryPath },
        })
      : null,
  );
  const { visibleEntries, exactEntry } = filterFilesystemBrowseEntries(
    listing.data?.entries ?? [],
    browsePath.filterQuery,
  );
  const matches = browsePath.isBrowsing
    ? []
    : input.projects
        .filter((project) => matchesProjectSearch(project, input.query))
        .toSorted((a, b) => a.title.localeCompare(b.title));

  let choice: ExistingProjectChoice | null = null;
  if (browsePath.isBrowsing) {
    const path = chosenFolderPath({
      query: input.query,
      canBrowse: access.canReadFiles,
      listedPath: listing.error ? null : (listing.data?.parentPath ?? null),
      exactEntryPath: exactEntry?.fullPath ?? null,
      platform,
    });
    const known =
      path === null
        ? undefined
        : findProjectByPath(
            input.projects.filter((project) => project.environmentId === input.environmentId),
            path,
          );
    if (known) choice = { kind: "project", project: known };
    else if (path !== null) choice = { kind: "folder", path };
  } else {
    const project = matches.find((candidate) => projectKeyOf(candidate) === input.projectKey);
    if (project) choice = { kind: "project", project };
  }

  return { access, browsePath, listing, visibleEntries, matches, choice };
}

function PickerRow(props: {
  readonly icon: ReactNode;
  readonly selected?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.selected}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none hover:bg-muted/50 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        props.selected && "bg-muted",
      )}
      onClick={props.onClick}
    >
      {props.icon}
      {props.children}
      {props.selected ? <CheckIcon className="ms-auto size-4 shrink-0" /> : null}
    </button>
  );
}

export function ExistingProjectPicker(props: {
  readonly picker: ReturnType<typeof useExistingProjectPicker>;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onProjectPick: (projectKey: string) => void;
  readonly hasProjects: boolean;
  readonly canAddProjects: boolean;
  readonly browsing: boolean;
  readonly onBrowse: () => void;
  readonly onSubmit: () => void;
}) {
  const { access, browsePath, listing, visibleEntries, matches, choice } = props.picker;
  const folderIcon = <FolderIcon className="size-4 shrink-0 text-muted-foreground" />;
  const parentPath = browsePath.canBrowseUp ? browsePath.parentPath : null;
  const hidden = visibleEntries.length - FOLDER_LIMIT;
  const note = (text: string, role?: "alert" | "status") => (
    <p role={role} className="px-2 py-1.5 text-sm text-muted-foreground">
      {text}
    </p>
  );

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="existing-project-query">Project or folder</Label>
      <div className="flex min-w-0 gap-1.5">
        <Input
          id="existing-project-query"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          value={props.query}
          placeholder="Search your projects, or type a path"
          onChange={(event) => props.onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            const [first] = matches;
            if (choice !== null) props.onSubmit();
            else if (first && props.query.trim() !== "") props.onProjectPick(projectKeyOf(first));
          }}
        />
        <Button
          variant="outline"
          className="shrink-0"
          disabled={props.browsing}
          onClick={props.onBrowse}
        >
          <FolderOpenIcon />
          Browse…
        </Button>
      </div>
      <div className="flex min-h-6 items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{browsePath.isBrowsing ? "Folders" : "Already in Codepit"}</span>
        {browsePath.isBrowsing && props.hasProjects ? (
          <Button size="xs" variant="ghost" onClick={() => props.onQueryChange("")}>
            Back to your projects
          </Button>
        ) : null}
      </div>
      <div className="h-48 overflow-y-auto rounded-lg border border-border p-1">
        {browsePath.isBrowsing ? (
          <>
            {parentPath !== null ? (
              <PickerRow
                icon={<CornerLeftUpIcon className="size-4 shrink-0 text-muted-foreground" />}
                onClick={() => props.onQueryChange(parentPath)}
              >
                Parent folder
              </PickerRow>
            ) : null}
            {visibleEntries.slice(0, FOLDER_LIMIT).map((entry) => (
              <PickerRow
                key={entry.fullPath}
                icon={folderIcon}
                onClick={() =>
                  props.onQueryChange(appendBrowsePathSegment(browsePath.directoryPath, entry.name))
                }
              >
                <span className="min-w-0 truncate" dir={textDirection(entry.name)}>
                  {entry.name}
                </span>
              </PickerRow>
            ))}
            {listing.error
              ? note("This folder can't be opened. Check the path.", "alert")
              : access.isPending || (listing.isPending && listing.data === null)
                ? note("Loading folders…", "status")
                : !access.canReadFiles
                  ? note(
                      access.error ??
                        "This connection can't browse folders. Type the folder's full path.",
                    )
                  : visibleEntries.length === 0
                    ? note(browsePath.filterQuery === "" ? "No folders in here." : "No match.")
                    : hidden > 0
                      ? note(`${hidden} more. Keep typing to narrow the list.`)
                      : null}
          </>
        ) : matches.length > 0 ? (
          matches.map((project) => (
            <PickerRow
              key={projectKeyOf(project)}
              icon={folderIcon}
              selected={choice?.kind === "project" && choice.project === project}
              onClick={() => props.onProjectPick(projectKeyOf(project))}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate" dir={textDirection(project.title)}>
                  {project.title}
                </span>
                <span className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                  {project.workspaceRoot}
                </span>
              </span>
            </PickerRow>
          ))
        ) : (
          note(
            props.hasProjects
              ? "No project matches. Browse to open any other folder."
              : "No projects yet. Browse to open a folder.",
          )
        )}
      </div>
      <p className="min-h-4 text-xs text-muted-foreground" aria-live="polite">
        {choice === null ? (
          browsePath.isBrowsing ? (
            "Go into the folder you want to open."
          ) : (
            "Not listed? Browse to open any folder or repository."
          )
        ) : choice.kind === "folder" && !props.canAddProjects ? (
          "This connection can't add projects."
        ) : (
          <>
            Opens{" "}
            <code className="font-mono break-all" dir="ltr">
              {choice.kind === "project" ? choice.project.workspaceRoot : choice.path}
            </code>
            {choice.kind === "folder" ? " and adds it to your projects" : null}
          </>
        )}
      </p>
    </div>
  );
}
