import { thrownErrorMessage } from "@codepit/client-runtime/errors";
import { getAddProjectInitialQuery } from "@codepit/client-runtime/operations/projects";
import {
  ensureBrowseDirectoryPath,
  inferProjectTitleFromPath,
} from "@codepit/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@codepit/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@codepit/contracts/auth";
import { CommandId, type EnvironmentId, type ProjectId } from "@codepit/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { FolderOpenIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { toastManager } from "../components/ui/toast";
import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";
import { readLocalApi } from "../localApi";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { newProjectId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects, useProjects } from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { projectEnvironment } from "../state/projects";
import { useEnvironmentScope } from "../state/session";
import { projectFolderName, projectFolderPath, typedFolderName } from "./codepitProjectFolder";
import { addAgentTab, addTerminalTab } from "./codepitNavigation";
import { readCodepitState, useCodepitStore } from "./codepitStore";
import { CODEPIT_TEMPLATES, type CodepitTemplateId } from "./codepitTemplates";
import { ExistingProjectPicker, useExistingProjectPicker } from "./ExistingProjectPicker";

const NO_TOPIC = "__none__";
const NEW_TOPIC = "__new__";

/** What a workspace opens in. */
interface WorkspaceProject {
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}

/** The project once its creation reached this client, with its folder resolved; null on timeout. */
async function arrivedProject(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): Promise<WorkspaceProject | null> {
  for (let waited = 0; waited < 5000; waited += 100) {
    const found = readProjects().find(
      (project) => project.environmentId === environmentId && project.id === projectId,
    );
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

export function NewWorkspaceDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaultTopicId?: string | null;
}) {
  const router = useRouter();
  const projects = useProjects().filter((project) => !project.isScratch);
  const topics = useCodepitStore((state) => state.topics);
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [existingQuery, setExistingQuery] = useState("");
  const [name, setName] = useState("");
  const [topicId, setTopicId] = useState<string>(props.defaultTopicId ?? NO_TOPIC);
  const [topicName, setTopicName] = useState("");
  const [template, setTemplate] = useState<CodepitTemplateId>("agent-terminal");
  const messages = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const canAddProjects = useEnvironmentScope(primaryEnvironmentId, AuthOrchestrationOperateScope);
  const [picked, setPicked] = useState<"existing" | "new" | null>(null);
  const mode = picked ?? (projects.length === 0 ? "new" : "existing");
  const [projectName, setProjectName] = useState("");
  const [folderOverride, setFolderOverride] = useState<string | null>(null);
  const [locationOverride, setLocationOverride] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const primaryEnvironment = environments.find(
    (each) => each.environmentId === primaryEnvironmentId,
  );
  const baseFolder = getAddProjectInitialQuery(
    primaryEnvironment?.serverConfig?.settings.addProjectBaseDirectory,
  );
  const location = locationOverride ?? baseFolder;
  // Once edited, the folder name stops following the project name; its ends are tidied here.
  const folder = projectFolderName(folderOverride ?? projectName);
  // The system's folder picker sees this machine, so it only helps when the projects live here.
  const canPickFolder =
    typeof window !== "undefined" &&
    window.desktopBridge !== undefined &&
    primaryEnvironment !== undefined &&
    (primaryEnvironment.entry.target._tag === "PrimaryConnectionTarget" ||
      isDesktopLocalConnectionTarget(primaryEnvironment.entry.target));
  const [pickingFolder, setPickingFolder] = useState(false);
  /** The folder picked in the system's dialog; null when cancelled, undefined when it can't open. */
  const pickFolder = async (start: string) => {
    setPickingFolder(true);
    // The picker can't read `~`; it starts at its own default then.
    const picked = await readLocalApi()
      ?.dialogs.pickFolder(start.startsWith("/") ? { initialPath: start } : undefined)
      .catch(() => undefined);
    setPickingFolder(false);
    return picked;
  };
  const pickLocation = async () => {
    const picked = await pickFolder(location.trim());
    if (picked) setLocationOverride(picked);
  };
  const browseExisting = async () => {
    const start = existingPicker.browsePath.directoryPath || baseFolder;
    const picked = canPickFolder ? await pickFolder(start) : undefined;
    if (picked === null) return;
    setExistingQuery(ensureBrowseDirectoryPath(picked ?? start));
  };
  const newFolder = projectFolderPath(location, folder);

  const existingPicker = useExistingProjectPicker({
    environmentId: primaryEnvironmentId,
    projects,
    query: existingQuery,
    projectKey,
    enabled: props.open && mode === "existing",
  });
  const existing = existingPicker.choice;
  const existingTitle =
    existing === null
      ? null
      : existing.kind === "project"
        ? existing.project.title
        : inferProjectTitleFromPath(existing.path);

  const reset = () => {
    setName("");
    setProjectName("");
    setFolderOverride(null);
    setLocationOverride(null);
    setPicked(null);
    setProjectKey(null);
    setExistingQuery("");
    setTopicId(NO_TOPIC);
    setTopicName("");
  };

  /** Opens the workspace in `opened`, with the chosen template's tabs. */
  const openWorkspace = async (opened: WorkspaceProject) => {
    const newTopicName = topicName.trim();
    const chosenTopicId =
      topicId === NEW_TOPIC && newTopicName !== ""
        ? readCodepitState().addTopic(newTopicName)
        : topics.some((topic) => topic.id === topicId)
          ? topicId
          : null;
    const workspaceId = readCodepitState().addWorkspace({
      name: name.trim() || opened.title,
      topicId: chosenTopicId,
      environmentId: opened.environmentId,
      projectId: opened.id,
      cwd: opened.workspaceRoot,
    });
    props.onOpenChange(false);
    reset();
    const workspace = () =>
      readCodepitState().workspaces.find((candidate) => candidate.id === workspaceId);
    const plan = CODEPIT_TEMPLATES.find((candidate) => candidate.id === template);
    for (const terminal of plan?.terminals ?? []) {
      const current = workspace();
      if (current) addTerminalTab(router, current, { ...terminal, activate: false });
    }
    const current = workspace();
    if (!current) return;
    if (plan?.agent ?? true) {
      await addAgentTab(router, current);
    } else if (current.tabs[0]) {
      readCodepitState().setActiveTab(current.id, current.tabs[0].id);
    }
  };

  const failed = (description: string) => {
    setCreating(false);
    toastManager.add({ type: "error", title: "Could not add the project", description });
  };

  /** Registers a folder as a project, then opens the workspace in it. */
  const addProjectThenOpen = async (added: {
    readonly title: string;
    readonly workspaceRoot: string;
    readonly createWorkspaceRootIfMissing: boolean;
  }) => {
    if (primaryEnvironmentId === null) return;
    setCreating(true);
    const projectId = newProjectId();
    const created = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.create,
      {
        environmentId: primaryEnvironmentId,
        input: {
          projectId,
          commandId: CommandId.make(`codepit:new-project:${projectId}`),
          ...added,
          defaultModelSelection: null,
        },
      },
      { reportFailure: false },
    );
    if (created._tag === "Failure") {
      if (isAtomCommandInterrupted(created)) return setCreating(false);
      return failed(
        thrownErrorMessage(squashAtomCommandFailure(created), messages) ?? "An error occurred.",
      );
    }
    const opened = await arrivedProject(primaryEnvironmentId, projectId);
    if (opened === null) return failed("The project was added, but it did not show up in time.");
    // Starting the project from a template will go here, once there are some.
    setCreating(false);
    await openWorkspace(opened);
  };

  const ready =
    !creating &&
    (topicId !== NEW_TOPIC || topicName.trim() !== "") &&
    (mode === "new"
      ? canAddProjects && projectName.trim() !== "" && folder !== ""
      : existing !== null && (existing.kind === "project" || canAddProjects));
  const create = () => {
    if (!ready) return;
    if (mode === "new") {
      return addProjectThenOpen({
        title: projectName.trim(),
        workspaceRoot: newFolder,
        createWorkspaceRootIfMissing: true,
      });
    }
    if (existing?.kind === "project") return openWorkspace(existing.project);
    if (existing?.kind === "folder") {
      return addProjectThenOpen({
        title: inferProjectTitleFromPath(existing.path),
        workspaceRoot: existing.path,
        createWorkspaceRootIfMissing: false,
      });
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <ToggleGroup
              aria-label="Project"
              className="w-full"
              value={[mode]}
              onValueChange={(value) => {
                const next = value[0];
                if (next === "existing" || next === "new") setPicked(next);
              }}
            >
              <ToggleGroupItem className="min-w-0 flex-1" value="existing">
                Existing project
              </ToggleGroupItem>
              <ToggleGroupItem className="min-w-0 flex-1" value="new">
                New project
              </ToggleGroupItem>
            </ToggleGroup>
            {mode === "new" ? (
              canAddProjects ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-project-name">Project name</Label>
                    <Input
                      id="new-project-name"
                      autoFocus
                      value={projectName}
                      placeholder="my-app"
                      onChange={(event) => setProjectName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && ready) void create();
                      }}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-project-folder">Folder name</Label>
                    <Input
                      id="new-project-folder"
                      dir="ltr"
                      value={folderOverride ?? folder}
                      placeholder="my-app"
                      onChange={(event) => setFolderOverride(typedFolderName(event.target.value))}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-project-location">Location</Label>
                    <div className="flex min-w-0 gap-1.5">
                      <Input
                        id="new-project-location"
                        dir="ltr"
                        value={location}
                        onChange={(event) => setLocationOverride(event.target.value)}
                      />
                      {canPickFolder ? (
                        <Button
                          size="icon"
                          variant="outline"
                          className="shrink-0"
                          aria-label="Choose the location"
                          title="Choose the location"
                          disabled={pickingFolder}
                          onClick={() => void pickLocation()}
                        >
                          <FolderOpenIcon />
                        </Button>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      <code className="font-mono break-all" dir="ltr">
                        {folder === "" ? projectFolderPath(location, "…") : newFolder}
                      </code>
                    </p>
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">This connection can't add projects.</p>
              )
            ) : (
              <ExistingProjectPicker
                picker={existingPicker}
                query={existingQuery}
                onQueryChange={setExistingQuery}
                onProjectPick={setProjectKey}
                hasProjects={projects.length > 0}
                canAddProjects={canAddProjects}
                browsing={pickingFolder}
                onBrowse={() => void browseExisting()}
                onSubmit={() => void create()}
              />
            )}
            <div className="flex flex-col gap-1.5">
              <Label>Name</Label>
              <Input
                value={name}
                placeholder={
                  mode === "new"
                    ? projectName.trim() || "Workspace"
                    : (existingTitle ?? "Workspace")
                }
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && ready) void create();
                }}
              />
            </div>
            {topics.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <Label>Topic</Label>
                <Select value={topicId} onValueChange={(value) => setTopicId(value ?? NO_TOPIC)}>
                  <SelectTrigger aria-label="Topic">
                    <SelectValue>
                      {topicId === NEW_TOPIC
                        ? "New topic"
                        : (topics.find((topic) => topic.id === topicId)?.name ?? "No topic")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start" alignItemWithTrigger={false}>
                    <SelectItem value={NO_TOPIC}>No topic</SelectItem>
                    {topics.map((topic) => (
                      <SelectItem key={topic.id} value={topic.id}>
                        {topic.name}
                      </SelectItem>
                    ))}
                    <SelectItem value={NEW_TOPIC}>New topic…</SelectItem>
                  </SelectPopup>
                </Select>
                {topicId === NEW_TOPIC ? (
                  <Input
                    aria-label="New topic name"
                    value={topicName}
                    placeholder="Topic name"
                    onChange={(event) => setTopicName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && ready) void create();
                    }}
                  />
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label>Start with</Label>
              <Select
                value={template}
                onValueChange={(value) => setTemplate(value as CodepitTemplateId)}
              >
                <SelectTrigger aria-label="Start with">
                  <SelectValue>
                    {CODEPIT_TEMPLATES.find((candidate) => candidate.id === template)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {CODEPIT_TEMPLATES.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      <span className="flex flex-col">
                        <span>{candidate.label}</span>
                        <span className="text-xs text-muted-foreground">
                          {candidate.description}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!ready} onClick={() => void create()}>
            {creating ? "Opening…" : mode === "new" ? "Create" : "Open"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
